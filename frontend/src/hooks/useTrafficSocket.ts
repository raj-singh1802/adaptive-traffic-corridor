import { useEffect, useState } from "react";
import { socketUrl } from "../api";
import { pushSnapshot } from "../store/simStore";
import type { WorldName } from "../types/simulation";

export function useTrafficSocket(world: WorldName): boolean {
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    let socket: WebSocket | null = null;
    let timer: number | undefined;
    let delayMs = 500;
    let closed = false;

    const connect = () => {
      socket = new WebSocket(socketUrl(world));
      socket.onopen = () => {
        delayMs = 500;
        setConnected(true);
      };
      socket.onmessage = (event) => pushSnapshot(JSON.parse(event.data), performance.now());
      socket.onclose = () => {
        if (closed) return;
        setConnected(false);
        timer = window.setTimeout(connect, delayMs);
        delayMs = Math.min(delayMs * 2, 8000);
      };
    };
    connect();

    return () => {
      closed = true;
      window.clearTimeout(timer);
      socket?.close();
    };
  }, [world]);

  return connected;
}
