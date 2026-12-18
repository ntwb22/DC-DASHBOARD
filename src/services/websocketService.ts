/**
 * Tyrone Pro Server Real-Time WebSocket & SSE Service
 * ==================================================
 * Connects to the local Python backend WebSocket endpoint (ws://127.0.0.1:8000/ws/events).
 * Batches incoming high-frequency SSE/WS packets into a buffer and flushes state updates to the
 * React UI main thread on a 300ms throttled window (requestAnimationFrame) to prevent UI stuttering.
 */

class TelemetryWebSocketService {
  private socket: WebSocket | null = null;
  private isConnecting: boolean = false;
  private reconnectIntervalMs: number = 2000;
  private reconnectTimer: any = null;

  // Throttled SSE Event Buffer (300ms window)
  private eventBuffer: Array<any> = [];
  private throttleTimer: any = null;
  private THROTTLE_INTERVAL_MS: number = 300;

  private getWebSocketUrl(): string {
    try {
      const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
      // Route via current origin (Vite :3000 or Caddy :80 proxy -> /ws on backend :8000)
      if (window.location.host) {
        return `${protocol}//${window.location.host}/ws/events`;
      }
      const hostname = window.location.hostname || "127.0.0.1";
      return `${protocol}//${hostname}:8000/ws/events`;
    } catch (_) {}
    return "ws://127.0.0.1:8000/ws/events";
  }

  public async connect() {
    if (this.isConnecting || (this.socket && (this.socket.readyState === WebSocket.OPEN || this.socket.readyState === WebSocket.CONNECTING))) {
      return;
    }

    this.isConnecting = true;
    const wsUrl = this.getWebSocketUrl();

    try {
      // Wait for backend readiness via /api/health before opening WS so Vite avoids ECONNREFUSED ws proxy noise during boot
      const healthRes = await fetch("/api/health", { cache: "no-store" }).catch(() => null);
      if (!healthRes || !healthRes.ok) {
        this.isConnecting = false;
        this.scheduleReconnect();
        return;
      }

      this.socket = new WebSocket(wsUrl);

      this.socket.onopen = () => {
        this.isConnecting = false;
        this.reconnectIntervalMs = 2000; // Reset backoff interval on successful connection
        console.log(`⚡ [WebSocket] Connected to Tyrone Engine (${wsUrl})`);
        if (this.reconnectTimer) {
          clearTimeout(this.reconnectTimer);
          this.reconnectTimer = null;
        }
      };

      this.socket.onmessage = (event: MessageEvent) => {
        try {
          const data = JSON.parse(event.data);
          if (data.type === "REDFISH_EVENT" || data.type === "INVENTORY_UPDATED") {
            this.bufferEvent(data);
          }
        } catch (err) {
          console.warn("[WebSocket] Error parsing message:", err);
        }
      };

      this.socket.onerror = (error) => {
        // Quiet warning on initial startup or reconnect
        console.debug("[WebSocket] Socket connection notice:", error);
      };

      this.socket.onclose = () => {
        this.isConnecting = false;
        this.scheduleReconnect();
      };
    } catch (e) {
      this.isConnecting = false;
      this.scheduleReconnect();
    }
  }

  private bufferEvent(data: any) {
    this.eventBuffer.push(data);

    if (!this.throttleTimer) {
      this.throttleTimer = setTimeout(() => {
        this.flushEvents();
      }, this.THROTTLE_INTERVAL_MS);
    }
  }

  private flushEvents() {
    this.throttleTimer = null;
    if (this.eventBuffer.length === 0) return;

    const eventsToFlush = [...this.eventBuffer];
    this.eventBuffer = [];

    // Dispatch batched events on animation frame to keep React main thread smooth & lag-free
    requestAnimationFrame(() => {
      let shouldDispatchInventory = false;
      let latestInventoryDetail: any = null;

      eventsToFlush.forEach(data => {
        if (data.type === "REDFISH_EVENT") {
          const normalized = {
            id: data.id || `ws-${data.serverId || data.ip || "srv"}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            type: data.eventType || "System",
            severity: data.severity === "Critical" ? "Critical" : (data.severity === "Warning" ? "Warning" : "OK"),
            message: data.message || "Hardware event detected",
            timestamp: String(data.timestamp || new Date().toISOString().replace("T", " ").slice(0, 19)),
            server: data.server || data.ip || data.serverId || "Unknown",
            serverId: data.serverId,
            ip: data.ip || data.server,
            occurrences: data.occurrences || 1,
            source: data.source || "WS",
            rawType: data.type
          };
          window.dispatchEvent(new CustomEvent("hardware-event", { detail: normalized }));
          window.dispatchEvent(new CustomEvent("redfish-event", { detail: normalized }));
        }

        if (data.type === "INVENTORY_UPDATED") {
          shouldDispatchInventory = true;
          latestInventoryDetail = data;
        }
      });

      if (shouldDispatchInventory) {
        window.dispatchEvent(new CustomEvent("inventory-updated", { detail: latestInventoryDetail }));
      }
    });
  }

  private scheduleReconnect() {
    if (!this.reconnectTimer) {
      this.reconnectTimer = setTimeout(() => {
        this.reconnectTimer = null;
        this.connect();
      }, this.reconnectIntervalMs);
    }
  }

  public disconnect() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.throttleTimer) {
      clearTimeout(this.throttleTimer);
      this.throttleTimer = null;
    }
    if (this.socket) {
      this.socket.close();
      this.socket = null;
    }
    this.isConnecting = false;
  }
}

export const telemetryWsService = new TelemetryWebSocketService();
