import { NextResponse } from "next/server";
import { getDiscoverVersion } from "@/lib/discover-version";

// Clients poll this before refreshing the rail. A short CDN cache turns
// repeated polls into cache hits; the rail already tolerates a stale
// version until the next pull-to-refresh.
const CACHE_HEADERS = {
  "Cache-Control": "public, max-age=30, s-maxage=60, stale-while-revalidate=300",
};

export async function GET() {
  const version = await getDiscoverVersion();
  return NextResponse.json({ version }, { headers: CACHE_HEADERS });
}
