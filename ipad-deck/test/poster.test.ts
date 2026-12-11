import { beforeEach, describe, expect, test } from "bun:test";

import { clearPosterCache, lookupPoster, showName } from "../src/poster.ts";

describe("streaming titles", () => {
  test("keeps the show name and drops the service and season", () => {
    expect(showName("Prime Video: Brooklyn Nine-Nine - Season 4")).toBe("Brooklyn Nine-Nine");
    expect(showName("Prime Video: The Grand Tour - S04E01 - Coral Palms")).toBe("The Grand Tour");
    expect(showName("Netflix: Stranger Things")).toBe("Stranger Things");
    expect(showName("Disney+: The Mandalorian - Season 2")).toBe("The Mandalorian");
    expect(showName("Prime Video: Brooklyn Nine-Nine (Season 4)")).toBe("Brooklyn Nine-Nine");
  });

  test("does not look up music, landing pages or plain titles", () => {
    expect(showName("Don't Stop")).toBeUndefined();
    expect(showName("YouTube: A music video")).toBeUndefined();
    expect(showName("Prime Video")).toBeUndefined();
    expect(showName("Amazon Prime Video")).toBeUndefined();
    expect(showName("")).toBeUndefined();
  });
});

describe("the TVmaze poster", () => {
  beforeEach(() => clearPosterCache());

  test("returns a TVmaze image and caches it per show", async () => {
    let calls = 0;
    const fetcher = async () => {
      calls += 1;
      return new Response(
        JSON.stringify({ image: { original: "https://static.tvmaze.com/uploads/poster.jpg" } }),
        { headers: { "content-type": "application/json" } },
      );
    };
    const title = "Prime Video: Brooklyn Nine-Nine - Season 4";
    expect(await lookupPoster(title, { fetcher, now: () => 1000 })).toBe(
      "https://static.tvmaze.com/uploads/poster.jpg",
    );
    expect(await lookupPoster(title, { fetcher, now: () => 2000 })).toBe(
      "https://static.tvmaze.com/uploads/poster.jpg",
    );
    expect(calls).toBe(1);
  });

  test("a miss is undefined and is not retried on every poll", async () => {
    let calls = 0;
    const fetcher = async () => {
      calls += 1;
      return new Response("not found", { status: 404 });
    };
    const title = "Prime Video: A Show That Is Not Listed - Season 1";
    expect(await lookupPoster(title, { fetcher, now: () => 3000 })).toBeUndefined();
    expect(await lookupPoster(title, { fetcher, now: () => 4000 })).toBeUndefined();
    expect(calls).toBe(1);
  });

  test("refuses an image from another host", async () => {
    const fetcher = async () =>
      new Response(JSON.stringify({ image: { original: "https://evil.example/poster.jpg" } }), {
        headers: { "content-type": "application/json" },
      });
    expect(await lookupPoster("Prime Video: Test Show - Season 1", { fetcher, now: () => 5000 })).toBeUndefined();
  });

  test("an offline lookup is not cached as a miss", async () => {
    let calls = 0;
    const fetcher = async () => {
      calls += 1;
      throw new Error("offline");
    };
    const title = "Prime Video: Offline Show - Season 2";
    expect(await lookupPoster(title, { fetcher, now: () => 6000 })).toBeUndefined();
    expect(await lookupPoster(title, { fetcher, now: () => 7000 })).toBeUndefined();
    expect(calls).toBe(2);
  });
});
