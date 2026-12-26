import { handleMediaProxyGet } from "@/lib/media/proxy";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  return handleMediaProxyGet(request);
}
