import { cachedJsonFetch } from "@/lib/public-api/render";

export function GET() {
  return cachedJsonFetch(
    "https://bible.helloao.org/api/BSB/books.json",
    86400,
  );
}
