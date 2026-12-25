import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("./_core/heartbeat", () => ({
  listHeartbeatJobs: vi.fn(),
  createHeartbeatJob: vi.fn(),
  updateHeartbeatJob: vi.fn(),
  deleteHeartbeatJob: vi.fn(),
}));

import { createHeartbeatJob, deleteHeartbeatJob, listHeartbeatJobs, updateHeartbeatJob } from "./_core/heartbeat";
import {
  DEALS_CRON_PATH,
  DEALS_JOB_DEFINITIONS,
  DEALS_RETIRED_JOB_NAMES,
  dealsJobNeedsReconcile,
  ensureDealsCron,
  ensureStatsSyncCron,
  STATS_CRON_EXPRESSION,
  STATS_CRON_JOB_NAME,
  STATS_CRON_PATH,
} from "./registerCron";

const listMock = vi.mocked(listHeartbeatJobs);
const createMock = vi.mocked(createHeartbeatJob);
const updateMock = vi.mocked(updateHeartbeatJob);
const deleteMock = vi.mocked(deleteHeartbeatJob);

afterEach(() => {
  listMock.mockReset();
  createMock.mockReset();
  updateMock.mockReset();
  deleteMock.mockReset();
});

describe("ensureStatsSyncCron", () => {
  it("registers the daily stats-sync job when none exists", async () => {
    listMock.mockResolvedValue({ total: 0, actorUserId: "owner", jobs: [] });
    createMock.mockResolvedValue({ taskUid: "task-1" });

    await ensureStatsSyncCron();

    expect(createMock).toHaveBeenCalledTimes(1);
    const [job, session] = createMock.mock.calls[0];
    expect(job).toMatchObject({
      name: STATS_CRON_JOB_NAME,
      cron: STATS_CRON_EXPRESSION,
      path: STATS_CRON_PATH,
      method: "POST",
    });
    expect(session).toBe(""); // project-owner identity
  });

  it("is idempotent — does not re-create when the job already exists", async () => {
    listMock.mockResolvedValue({
      total: 1,
      actorUserId: "owner",
      jobs: [{ name: STATS_CRON_JOB_NAME } as never],
    });

    await ensureStatsSyncCron();

    expect(createMock).not.toHaveBeenCalled();
  });
});

describe("Builder Deals cron registration", () => {
  it("defines distinct six-field cron callbacks with the intended hourly FUB and alert payloads", () => {
    expect(new Set(DEALS_JOB_DEFINITIONS.map((job) => job.name)).size).toBe(DEALS_JOB_DEFINITIONS.length);
    for (const job of DEALS_JOB_DEFINITIONS) {
      expect(job.cron.trim().split(/\s+/)).toHaveLength(6);
      expect(job.path).toBe(DEALS_CRON_PATH);
      expect(job.payload).toEqual({ job: expect.any(String) });
    }
    expect(DEALS_JOB_DEFINITIONS).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: "builder-deals-fub-retry", cron: "17 0 * * * *", payload: { job: "fub" } }),
      expect.objectContaining({ name: "builder-deals-alert-digest", cron: "41 5 * * * *", payload: { job: "alerts" } }),
    ]));
  });

  it("creates every missing Builder Deals definition once under the project owner", async () => {
    listMock.mockResolvedValue({ total: 0, actorUserId: "owner", jobs: [] });
    createMock.mockResolvedValue({ taskUid: "task-deals" });

    await ensureDealsCron();

    expect(createMock).toHaveBeenCalledTimes(DEALS_JOB_DEFINITIONS.length);
    expect(createMock.mock.calls).toEqual(DEALS_JOB_DEFINITIONS.map((job) => [
      expect.objectContaining({
        name: job.name,
        cron: job.cron,
        path: DEALS_CRON_PATH,
        method: "POST",
        payload: job.payload,
        description: job.description,
      }),
      "",
    ]));
  });

  it("leaves an identical existing Builder Deals job untouched and creates only the missing definitions", async () => {
    const existing = DEALS_JOB_DEFINITIONS[0];
    listMock.mockResolvedValue({
      total: 1,
      actorUserId: "owner",
      jobs: [{ name: existing.name, taskUid: "existing", cronExpression: existing.cron, callbackPath: existing.path, callbackPayload: JSON.stringify(existing.payload) } as never],
    });
    createMock.mockResolvedValue({ taskUid: "task-deals" });

    await ensureDealsCron();

    expect(updateMock).not.toHaveBeenCalled();
    expect(createMock).toHaveBeenCalledTimes(DEALS_JOB_DEFINITIONS.length - 1);
    expect(createMock.mock.calls.map(([job]) => job.name)).not.toContain(existing.name);
    expect(createMock.mock.calls.map(([job]) => job.name)).toEqual(DEALS_JOB_DEFINITIONS.slice(1).map((job) => job.name));
  });

  it("repairs a previously registered job whose callback payload was omitted", async () => {
    const existing = DEALS_JOB_DEFINITIONS[0];
    listMock.mockResolvedValue({ total: 1, actorUserId: "owner", jobs: [{ name: existing.name, taskUid: "legacy-job", cronExpression: existing.cron, callbackPath: existing.path, callbackPayload: "{}" } as never] });
    createMock.mockResolvedValue({ taskUid: "task-deals" });
    updateMock.mockResolvedValue({});

    await ensureDealsCron();

    expect(updateMock).toHaveBeenCalledWith("legacy-job", expect.objectContaining({ payload: existing.payload }), "");
  });

  it.each([
    ["cron expression", (job: (typeof DEALS_JOB_DEFINITIONS)[number]) => ({ cronExpression: "0 45 0,23 * * *", callbackPath: job.path, callbackPayload: JSON.stringify(job.payload) })],
    ["callback path", (job: (typeof DEALS_JOB_DEFINITIONS)[number]) => ({ cronExpression: job.cron, callbackPath: "/api/scheduled/legacy", callbackPayload: JSON.stringify(job.payload) })],
  ])("reconciles a registered catalog job whose %s differs so the Chicago window can be reached", async (_, stale) => {
    const catalog = DEALS_JOB_DEFINITIONS.find((job) => job.payload.job === "catalog")!;
    listMock.mockResolvedValue({ total: 1, actorUserId: "owner", jobs: [{ name: catalog.name, taskUid: "stale-catalog", ...stale(catalog) } as never] });
    createMock.mockResolvedValue({ taskUid: "task-deals" });
    updateMock.mockResolvedValue({});

    await ensureDealsCron();

    expect(updateMock).toHaveBeenCalledTimes(1);
    expect(updateMock).toHaveBeenCalledWith("stale-catalog", { cron: catalog.cron, path: catalog.path, method: "POST", payload: catalog.payload, description: catalog.description }, "");
    expect(createMock.mock.calls.map(([job]) => job.name)).not.toContain(catalog.name);
  });

  it("runs the photo queue every 2 minutes on even minutes and the catalog on odd minutes, and moves earlier registrations over", () => {
    expect(DEALS_JOB_DEFINITIONS).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: "builder-deals-photo-queue", cron: "13 */2 * * * *", payload: { job: "photos" } }),
      expect.objectContaining({ name: "builder-deals-catalog-refresh", cron: "13 1-59/2 * * * *", payload: { job: "catalog" } }),
      expect.objectContaining({ name: "builder-deals-activity-note", cron: "47 30 6-12 * * *", payload: { job: "activity" } }),
    ]));
    const catalog = DEALS_JOB_DEFINITIONS.find((job) => job.payload.job === "catalog")!;
    const photoJob = DEALS_JOB_DEFINITIONS.find((job) => job.payload.job === "photos")!;
    // Earlier builds registered the catalog every 10 minutes and photos every 10 or 5: reconciled in place on the next boot.
    expect(dealsJobNeedsReconcile({ cronExpression: "0 */10 * * * *", callbackPath: DEALS_CRON_PATH, callbackPayload: '{"job":"catalog"}' }, catalog)).toBe(true);
    expect(dealsJobNeedsReconcile({ cronExpression: "0 */5 * * * *", callbackPath: DEALS_CRON_PATH, callbackPayload: '{"job":"photos"}' }, photoJob)).toBe(true);
    expect(dealsJobNeedsReconcile({ cronExpression: " 13 */2 * * * * ", callbackPath: DEALS_CRON_PATH, callbackPayload: '{"job":"photos"}' }, photoJob)).toBe(false);
  });

  it("runs three photo jobs half a minute apart, none on the catalog's start, now the backlog is cleared", () => {
    const photoJobs = DEALS_JOB_DEFINITIONS.filter((job) => job.payload.job === "photos");
    expect(photoJobs.map((job) => [job.name, job.cron])).toEqual([
      ["builder-deals-photo-queue", "13 */2 * * * *"],
      ["builder-deals-photo-queue-b", "43 */2 * * * *"],
      ["builder-deals-photo-queue-c", "43 1-59/2 * * * *"],
    ]);
    expect(new Set(DEALS_JOB_DEFINITIONS.map((job) => job.name)).size).toBe(DEALS_JOB_DEFINITIONS.length);
    // Second-of-the-2-minute-cycle each call starts at: photo jobs and the catalog call never share a start.
    const startsInCycle = (cron: string) => { const [sec, min] = cron.split(" "); return min === "*/2" ? [Number(sec)] : [60 + Number(sec)]; };
    const starts = [...photoJobs.flatMap((job) => startsInCycle(job.cron)), ...startsInCycle(DEALS_JOB_DEFINITIONS.find((job) => job.payload.job === "catalog")!.cron)].sort((a, b) => a - b);
    expect(starts).toEqual([13, 43, 73, 103]);
    // A retired name is never also a live definition.
    expect(DEALS_JOB_DEFINITIONS.filter((job) => DEALS_RETIRED_JOB_NAMES.includes(job.name))).toEqual([]);
  });

  it("deletes the retired photo jobs an earlier build registered, and keeps going when one delete fails", async () => {
    const live = DEALS_JOB_DEFINITIONS.map((job, index) => ({ taskUid: `live-${index}`, name: job.name, cronExpression: job.cron, callbackPath: job.path, callbackMethod: "POST", callbackPayload: JSON.stringify(job.payload), description: job.description, isEnable: true, nextExecutionAt: null }));
    const retired = DEALS_RETIRED_JOB_NAMES.map((name, index) => ({ taskUid: `old-${index}`, name, cronExpression: "28 */2 * * * *", callbackPath: DEALS_CRON_PATH, callbackMethod: "POST", callbackPayload: '{"job":"photos"}', description: "", isEnable: true, nextExecutionAt: null }));
    listMock.mockResolvedValue({ total: live.length + retired.length, actorUserId: "owner", jobs: [...live, ...retired] } as never);
    deleteMock.mockRejectedValueOnce(new Error("scheduler busy")).mockResolvedValue(undefined);

    await ensureDealsCron();

    expect(deleteMock.mock.calls.map(([taskUid]) => taskUid)).toEqual(["old-0", "old-1", "old-2", "old-3"]);
    expect(createMock).not.toHaveBeenCalled();
    expect(updateMock).not.toHaveBeenCalled();
  });

});

describe("ensureDealsCron error isolation", () => {
  it("keeps creating the remaining jobs when one is rejected", async () => {
    listMock.mockResolvedValue({ total: 0, actorUserId: "owner", jobs: [] });
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const rejected = DEALS_JOB_DEFINITIONS[2].name;
    createMock.mockImplementation(async (job: { name: string }) => {
      if (job.name === rejected) throw new Error("scheduler rejected the expression");
      return { taskUid: `task-${job.name}` };
    });

    await ensureDealsCron();

    expect(createMock).toHaveBeenCalledTimes(DEALS_JOB_DEFINITIONS.length);
    expect(spy).toHaveBeenCalledWith(`[cron] could not register ${rejected}:`, "scheduler rejected the expression");
    spy.mockRestore();
  });

  it("never starts a job on second :00, where the shared scheduler drops most fires, and no two jobs share a start", () => {
    for (const job of DEALS_JOB_DEFINITIONS) expect(job.cron.split(" ")[0], job.name).not.toBe("0");
    const starts = DEALS_JOB_DEFINITIONS.map((job) => job.cron);
    expect(new Set(starts).size).toBe(starts.length);
  });

  it("registers the catalog job on odd minutes with a compact expression", () => {
    const catalog = DEALS_JOB_DEFINITIONS.find((job) => job.payload.job === "catalog");
    expect(catalog?.cron).toBe("13 1-59/2 * * * *");
  });
});

describe("reading the scheduler's job list", () => {
  it("reads every page, so a job past the first page is reconciled, not created again", async () => {
    const { listAllHeartbeatJobs } = await import("./registerCron");
    const job = (n: number) => ({ taskUid: `t${n}`, name: `job-${n}`, userId: "u", description: "", cronExpression: "1 * * * * *", callbackPath: "/x", callbackMethod: "POST", callbackPayload: "{}", isEnable: true });
    listMock.mockReset();
    listMock.mockImplementation(async (_session, pagination) => {
      const page = pagination?.page ?? 1;
      const size = pagination?.pageSize ?? 10;
      const all = Array.from({ length: 130 }, (_, i) => job(i));
      return { total: 130, actorUserId: "u", jobs: all.slice((page - 1) * size, page * size) };
    });
    const { total, jobs } = await listAllHeartbeatJobs("");
    expect([total, jobs.length, jobs.at(-1)?.name]).toEqual([130, 130, "job-129"]);
    expect(listMock).toHaveBeenCalledTimes(2);
  });
});

describe("re-arming jobs the scheduler stopped advancing", () => {
  it("re-saves a Builder Deals job whose next run is more than ten minutes past, and one registered elsewhere, enabled with its own schedule", async () => {
    const { ensureDealsCron, heartbeatJobIsStuck, DEALS_JOB_DEFINITIONS: defs } = await import("./registerCron");
    const now = Date.now();
    const trec = defs.find((job) => job.name === "builder-deals-trec-import")!;
    const registered = defs.map((def, i) => ({ taskUid: `t${i}`, name: def.name, userId: "u", description: def.description, cronExpression: def.cron, callbackPath: def.path, callbackMethod: "POST", callbackPayload: JSON.stringify(def.payload), isEnable: true, nextExecutionAt: new Date(now + 60_000).toISOString() }));
    registered.find((job) => job.name === trec.name)!.nextExecutionAt = new Date(now - 30 * 60_000).toISOString();
    const stats = { taskUid: "s1", name: "daily-stats-sync", userId: "u", description: "stats", cronExpression: "0 0 9 * * *", callbackPath: "/api/scheduled/stats", callbackMethod: "POST", callbackPayload: "", isEnable: true, nextExecutionAt: new Date(now - 20 * 60 * 60_000).toISOString() };
    listMock.mockReset();
    listMock.mockResolvedValue({ total: registered.length + 1, actorUserId: "u", jobs: [...registered, stats] });
    vi.mocked(updateHeartbeatJob).mockReset();
    vi.mocked(updateHeartbeatJob).mockResolvedValue({});
    await ensureDealsCron();
    const calls = vi.mocked(updateHeartbeatJob).mock.calls.map(([uid, patch]) => [uid, (patch as { cron?: string; enable?: boolean }).cron, (patch as { enable?: boolean }).enable]);
    expect(calls).toEqual([[registered.find((job) => job.name === trec.name)!.taskUid, trec.cron, true], ["s1", "0 0 9 * * *", true]]);
    expect(heartbeatJobIsStuck({ isEnable: true, nextExecutionAt: new Date(now - 5 * 60_000).toISOString() })).toBe(false);
    expect(heartbeatJobIsStuck({ isEnable: false, nextExecutionAt: new Date(now - 60 * 60_000).toISOString() })).toBe(false);
  });
});
