import { createClient } from "@supabase/supabase-js";
import { expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import postPreview from "@/app/(app)/post/[id]/opengraph-image";
import { NextRequest } from "next/server";
import { GET as shareImage } from "@/app/api/posts/[id]/share-image/route";
import PostDetailPage, { generateMetadata } from "@/app/(app)/post/[id]/page";

vi.mock("next/og", () => ({
  ImageResponse: class extends Response {
    constructor(element: ReactElement) {
      super(renderToStaticMarkup(element));
    }
  },
}));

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
      expect(result.props.children.some((child: { props?: { sharePost?: unknown } } | null) =>
        child?.props?.sharePost)).toBe(viewer === "owner");
      const preview = await postPreview({ params });
      expect(await preview.text()).not.toContain("Private title");
      const image = await shareImage(new NextRequest("https://example.test/image"), { params });
      if (viewer === "owner") {
        expect(image.headers.get("cache-control")).toBe("private, no-store");
        expect(await image.text()).toContain("Private title");
      } else {
        expect(image.status).toBe(404);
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
