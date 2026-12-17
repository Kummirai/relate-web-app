import { NextRequest } from "next/server";
import { supabaseRpc } from "@/lib/supabase-rpc";
import { publicError, publicJson, publicOptions, publicTooMany } from "@/lib/public-api/render";
import { rateLimit, rateLimitHeaders } from "@/lib/public-api/rate-limit";
import { clientIp } from "@/lib/public-api/request";

/**
 * Public merch catalogue.
 *
 *   GET /api/store                  Active items, newest first.
 *   GET /api/store?category=Apparel Filter by category.
 *
 * Reads are intentionally unauthenticated — the storefront is public. The
 * storefront falls back to the bundled STORE_ITEMS constants when this returns
 * an empty list, so an unseeded database never blanks the store.
 *
 * The rows live in Supabase `store_items`; `store_catalog` hides unpublished
 * items unless the caller is an admin.
 */
export async function GET(request: NextRequest) {
  try {
    const rl = rateLimit(`store:${clientIp(request)}`);
    if (!rl.ok) {
      return publicTooMany();
    }

    const { searchParams } = new URL(request.url);
    const category = searchParams.get("category") ?? "";

    const rows = await supabaseRpc<unknown[]>("store_catalog", {
      p_category: category === "all" ? "" : category,
      p_all: searchParams.get("all") === "1",
      p_limit: 200,
    });

    return publicJson(
      { data: Array.isArray(rows) ? rows : [] },
      { headers: rateLimitHeaders(rl) },
    );
  } catch {
    return publicError();
  }
}

export { publicOptions as OPTIONS };
