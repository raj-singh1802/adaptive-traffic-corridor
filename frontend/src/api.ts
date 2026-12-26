import type { Network, WorldName } from "./types/simulation";

export const API_URL: string = import.meta.env.VITE_API_URL ?? "http://localhost:8000";

export function socketUrl(world: WorldName): string {
  return `${API_URL.replace(/^http/, "ws")}/ws/simulation?world=${world}`;
}

export async function fetchNetwork(): Promise<Network> {
  const response = await fetch(`${API_URL}/api/network`);
  if (!response.ok) throw new Error(`network request failed: ${response.status}`);
  return response.json();
}

export async function command(path: string, body?: object): Promise<void> {
  const response = await fetch(`${API_URL}/api/${path}`, {
    method: "POST",
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!response.ok) throw new Error(`${path} failed (${response.status})`);
}
