import { fetch as undiciFetch, ProxyAgent } from "undici";

const proxyAgents = new Map<string, ProxyAgent>();

export function normalizeProxyUrl(raw?: string | null): string | null {
  const cleaned = String(raw || "").trim();
  if (!cleaned) return null;
  let parsed: URL;
  try {
    parsed = new URL(cleaned);
  } catch {
    throw new Error("Enter a valid HTTP or HTTPS proxy URL (e.g. http://127.0.0.1:7890).");
  }
  const protocol = parsed.protocol.toLowerCase();
  if (protocol !== "http:" && protocol !== "https:") {
    throw new Error("Proxy URL must use http:// or https://.");
  }
  return parsed.toString();
}

function getProxyAgent(proxyUrl: string): ProxyAgent {
  let agent = proxyAgents.get(proxyUrl);
  if (!agent) {
    agent = new ProxyAgent(proxyUrl);
    proxyAgents.set(proxyUrl, agent);
  }
  return agent;
}

export function formatCivitaiHttpError(status: number, statusText: string, bodySnippet = ""): string {
  if (status === 451 || bodySnippet.includes("REGION_BLOCKED")) {
    return (
      "Civitai blocked requests from this server's region (HTTP 451 REGION_BLOCKED). " +
      "Cloud workspaces hosted in restricted regions cannot fetch directly from Civitai. " +
      "Use Upload Folder / ZIP or Paste Civitai JSON instead, or set an outbound Proxy URL in Settings."
    );
  }
  if (status === 401 || status === 403) {
    return `Civitai authorization failed (HTTP ${status}). Check your Civitai API key in Settings.`;
  }
  return `Civitai request failed (${status} ${statusText})`;
}

export async function appFetch(
  url: string,
  init: RequestInit = {},
  proxyUrl?: string | null
): Promise<Response> {
  const normalizedProxy = proxyUrl ? normalizeProxyUrl(proxyUrl) : null;
  if (!normalizedProxy) {
    return fetch(url, init);
  }

  const dispatcher = getProxyAgent(normalizedProxy);
  const response = await undiciFetch(url, {
    ...(init as any),
    dispatcher,
  });
  return response as unknown as Response;
}
