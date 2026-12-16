import { afterEach, describe, expect, it, vi } from "vitest";

const listHtsCodeIndexRowsPostgres = vi.hoisted(() =>
  vi.fn(async (editionId: string) => {
    await new Promise((resolve) => setTimeout(resolve, 20));
    return [
      {
        id: `${editionId}-1`,
        htsCode: "7323.93.00.00",
        normalizedCode: "7323930000",
        parentCode: "73239300",
        description: "Of stainless steel",
        classificationLevel: "statistical",
        generalRate: "Free",
        specialRate: null,
      },
    ];
  }),
);

vi.mock("../../database/postgres/pool", () => ({
  isPostgresProvider: () => true,
}));

vi.mock("./hts.postgres", () => ({
  listHtsCodeIndexRowsPostgres,
}));

describe("hts-edition-index-cache", () => {
  afterEach(async () => {
    const { clearHtsEditionIndexCache } = await import(
      "./hts-edition-index-cache"
    );
    clearHtsEditionIndexCache();
    listHtsCodeIndexRowsPostgres.mockClear();
  });

  it("single-flights parallel loads for the same edition", async () => {
    const { getHtsEditionIndex } = await import("./hts-edition-index-cache");
    const [a, b] = await Promise.all([
      getHtsEditionIndex("edition-a"),
      getHtsEditionIndex("edition-a"),
    ]);
    expect(a).toBe(b);
    expect(listHtsCodeIndexRowsPostgres).toHaveBeenCalledTimes(1);
    expect(a.rows).toHaveLength(1);
    expect(a.editionCodes[0]?.normalizedCode).toBe("7323930000");
  });

  it("reuses the warm cache within TTL", async () => {
    const { getHtsEditionIndex } = await import("./hts-edition-index-cache");
    await getHtsEditionIndex("edition-b");
    await getHtsEditionIndex("edition-b");
    expect(listHtsCodeIndexRowsPostgres).toHaveBeenCalledTimes(1);
  });
});
