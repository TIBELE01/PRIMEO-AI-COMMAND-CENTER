import { createRateLimiter, forwardClientError } from "@/services/monitoring/forward-client-error";
import { API_URL } from "@/utils/env";

const allow = createRateLimiter(20, 60_000);

export function POST(request: Request): Promise<Response> {
  return forwardClientError(request, { apiUrl: API_URL, allow });
}
