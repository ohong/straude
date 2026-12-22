import { createClient } from "@supabase/supabase-js";
import { expect, it, vi } from "vitest";
import PostDetailPage, { generateMetadata } from "@/app/(app)/post/[id]/page";

const session = vi.hoisted(() => ({ viewer: null as string | null }));
vi.mock("@/lib/supabase/auth", () => ({
  getAuthIdentity: () => session.viewer && { id: session.viewer },
  getAuthContext: () => ({ identity: session.viewer && { id: session.viewer } }),
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: () => db }));
vi.mock("@/lib/supabase/service", () => ({ getServiceClient: () => service }));

const usageReads: URLSearchParams[] = [];
const author = { id: "owner", username: "author", is_public: false };
const makeClient = (privileged: boolean) => createClient("https://example.invalid", "test", {
  global: {
    fetch: async (input) => {
      const url = new URL(String(input));
      switch (url.pathname.split("/").at(-1)) {
        case "posts":
          return Response.json({ id: "post", user_id: author.id, user: author, daily_usage_id: "usage", daily_usage: null, title: "Private title" });
        case "daily_usage":
          if (!privileged) return Response.json([]);
          usageReads.push(url.searchParams);
          return Response.json({ cost_usd: 42, is_verified: true });
        case "users":
          return Response.json(author);
        case "follows":
          return Response.json(url.searchParams.get("follower_id") === "eq.approved" ? [{ id: "follow" }] : []);
        case "kudos":
        case "comments":
          return Response.json([]);
        default:
          throw new Error("Unexpected table");
      }
    },
  },
});

const db = makeClient(false);
const service = makeClient(true);
const params = Promise.resolve({ id: "post" });
const searchParams = Promise.resolve({});

it.each(["owner", "approved", "pending", "stranger", null])(
  "applies the private post audience for %s and keeps previews private",
  async (viewer) => {
    usageReads.length = 0;
    session.viewer = viewer;
    const metadata = await generateMetadata({ params });
    expect(usageReads).toHaveLength(0);
    expect(metadata.title).toBe("Post");
    expect(metadata.robots).toMatchObject({ index: false });
    const page = PostDetailPage({ params, searchParams });
    if (viewer === "owner" || viewer === "approved") {
      const result = await page;
      if (viewer === "approved") {
        expect(result.props.children).toContainEqual(expect.objectContaining({
          props: expect.objectContaining({
            post: expect.objectContaining({ daily_usage: { cost_usd: 42, is_verified: true } }),
          }),
        }));
        expect(usageReads[0].get("id")).toBe("eq.usage");
        expect(usageReads[0].get("user_id")).toBe("eq.owner");
        expect(usageReads[0].get("select")).not.toMatch(/raw_hash|collector_meta/);
      }
    } else {
      await expect(page).rejects.toThrow("404");
      expect(usageReads).toHaveLength(0);
    }
  },
);
