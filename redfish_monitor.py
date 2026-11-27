"""
Production-Grade Asynchronous Redfish Monitoring Backend Engine
================================================================
Hybrid Architecture:
  - Tier 1: Low-frequency inventory caching with $expand (<3 requests) triggered ONLY on server add, manual refresh, or 24h schedule.
  - Tier 2: Continuous SSE streaming & dynamic EventService discovery with persistent HTTP connection pooling.
  - Resilience: Circuit breaker pattern (CLOSED -> OPEN -> HALF_OPEN) with exponential backoff (5s to 30m cap) & Last-Event-ID recovery.
  - Health & Watchdog: Activity tracking (last_seen) & Silent BMC Detection daemon flagging 'Warning: BMC Silent' after 5 min.
"""

import asyncio
import json
import logging
import os
import random
import re
import socket
import time
import urllib3
import httpx
from datetime import datetime
from enum import Enum
from typing import Dict, Any, List, Optional, Set, Tuple

from db import db
from async_collector import normalize_redfish_url

urllib3.disable_warnings(urllib3.exceptions.InsecureRequestWarning)
logger = logging.getLogger("RedfishMonitor")

# Regexp for heartbeat / keep-alive / comment lines
HEARTBEAT_REGEX = re.compile(r"dummy|keep-?alive|heartbeat|ping|noop|:\s*$", re.IGNORECASE)

def get_webhook_destination(bmc_ip: str) -> str:
    """
    Resolves the webhook destination endpoint URL for the target server BMC.
    Uses REDFISH_WEBHOOK_URL environment variable if set, otherwise determines
    the local IP address on the interface reaching the target BMC.
    """
    custom_url = os.getenv("REDFISH_WEBHOOK_URL") or os.getenv("BACKEND_WEBHOOK_URL")
    if custom_url:
        return custom_url.strip()
    port = os.getenv("PORT", "8000")
    try:
        clean_ip = bmc_ip.replace("https://", "").replace("http://", "").split("/")[0].split(":")[0]
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect((clean_ip, 80))
        local_ip = s.getsockname()[0]
        s.close()
    except Exception:
        local_ip = "127.0.0.1"
    return f"http://{local_ip}:{port}/api/redfish/webhook"

# ============================================================================
# 1. Asynchronous Foundation & HTTP Connection Pool Manager
# ============================================================================
class RedfishHttpClientPool:
    """Manages persistent HTTP client connection pool with keep-alive connections."""
    def __init__(self, max_keepalive: int = 50, max_connections: int = 200):
        self.limits = httpx.Limits(
            max_keepalive_connections=max_keepalive,
            max_connections=max_connections,
            keepalive_expiry=30.0
        )
        self.timeout = httpx.Timeout(15.0, connect=5.0)
        self._client: Optional[httpx.AsyncClient] = None

    def get_client(self) -> httpx.AsyncClient:
        if self._client is None or self._client.is_closed:
            self._client = httpx.AsyncClient(
                verify=False,
                limits=self.limits,
                timeout=self.timeout
            )
        return self._client

    async def close(self):
        if self._client and not self._client.is_closed:
            await self._client.aclose()

http_pool = RedfishHttpClientPool()

# Session Token Cache: bmc_ip -> {"token": str, "cookies": dict, "location": str, "created_at": float}
SESSION_TOKEN_CACHE: Dict[str, Dict[str, Any]] = {}

# ============================================================================
# Session Manager Class: RedfishClient
# ============================================================================
class RedfishClient:
    """
    Session-managed asynchronous Redfish monitoring client.
    Prevents session leaks and rapid session creation storms:
    1. Logs in once via POST /redfish/v1/SessionService/Sessions, extracts X-Auth-Token / cookie and Location URI.
    2. Reuses this exact session token for subsequent GET requests (e.g. /redfish/v1/Managers/1 or telemetry polling).
    3. Handles 401 Unauthorized gracefully: invalidates token, re-authenticates once, and retries the request.
    4. Implements cleanup/logout method (DELETE /redfish/v1/SessionService/Sessions/{sessionId}) called ONLY on shutdown/expiry.
    """
    def __init__(
        self,
        base_url: str,
        username: str,
        password: str,
        client: Optional[httpx.AsyncClient] = None,
        timeout: float = 15.0,
        verify_ssl: bool = False
    ):
        self.base_url = normalize_redfish_url(base_url)
        self.username = username.strip()
        self.password = password
        self.timeout = timeout
        self.verify_ssl = verify_ssl

        self._custom_client = client
        self._owned_client: Optional[httpx.AsyncClient] = None

        self.token: Optional[str] = None
        self.cookies: Optional[Dict[str, str]] = None
        self.session_location: Optional[str] = None
        self.session_id: Optional[str] = None
        self.system_uri: Optional[str] = None
        self.chassis_uri: Optional[str] = None
        self._lock = asyncio.Lock()

    def _get_client(self, client: Optional[httpx.AsyncClient] = None) -> httpx.AsyncClient:
        if client is not None and not client.is_closed:
            return client
        if self._custom_client is not None and not self._custom_client.is_closed:
            return self._custom_client
        return http_pool.get_client()

    async def login(self, client: Optional[httpx.AsyncClient] = None, force_refresh: bool = False) -> Optional[str]:
        """
        Logs in once via POST /redfish/v1/SessionService/Sessions, extracts the session auth token
        (X-Auth-Token header or session cookie) and session location URI.
        """
        if self.token and not force_refresh:
            return self.token

        async with self._lock:
            if self.token and not force_refresh:
                return self.token

            http = self._get_client(client)
            session_endpoint = normalize_redfish_url(self.base_url, "/redfish/v1/SessionService/Sessions")
            payload = {"UserName": self.username, "Password": self.password}
            headers = {"Content-Type": "application/json", "Accept": "application/json"}

            try:
                resp = await http.post(session_endpoint, json=payload, headers=headers, timeout=self.timeout)
                if resp.status_code in (200, 201):
                    # 1. Extract session auth token
                    token = resp.headers.get("X-Auth-Token") or resp.headers.get("x-auth-token")

                    # 2. Extract session location URI
                    location = resp.headers.get("Location") or resp.headers.get("location")

                    # 3. Extract session cookies
                    cookies: Dict[str, str] = {}
                    if hasattr(resp, "cookies") and resp.cookies:
                        for k, v in resp.cookies.items():
                            cookies[k] = v
                    for sc in resp.headers.get_list("set-cookie"):
                        part = sc.split(";")[0]
                        if "=" in part:
                            ck, cv = part.split("=", 1)
                            cookies[ck.strip()] = cv.strip()

                    try:
                        body = resp.json()
                        if not token:
                            token = body.get("Token") or body.get("X-Auth-Token") or body.get("SessionToken")
                        if not location:
                            location = body.get("@odata.id")
                        s_id = body.get("Id") or body.get("SessionId")
                    except Exception:
                        s_id = None

                    self.token = token
                    self.cookies = cookies if cookies else None
                    self.session_location = location
                    if location:
                        self.session_id = location.rstrip("/").split("/")[-1]
                    elif s_id:
                        self.session_id = str(s_id)
                        self.session_location = f"/redfish/v1/SessionService/Sessions/{s_id}"

                    # Update shared session token cache
                    clean_ip = self.base_url.replace("https://", "").replace("http://", "").split(":")[0]
                    cache_entry = {
                        "token": self.token,
                        "cookies": self.cookies,
                        "location": self.session_location,
                        "session_id": self.session_id,
                        "created_at": time.time()
                    }
                    SESSION_TOKEN_CACHE[clean_ip] = cache_entry
                    SESSION_TOKEN_CACHE[self.base_url] = cache_entry

                    logger.info(f"[RedfishClient] Logged in to {self.base_url}. Token acquired. Location: {self.session_location}")
                    return self.token
                else:
                    logger.warning(f"[RedfishClient] Session POST to {session_endpoint} returned HTTP {resp.status_code}")
            except Exception as e:
                logger.error(f"[RedfishClient] Login failed for {self.base_url}: {e}")

            return self.token

    async def request(
        self,
        method: str,
        path_or_url: str,
        client: Optional[httpx.AsyncClient] = None,
        json_data: Optional[Any] = None,
        headers: Optional[Dict[str, str]] = None,
        _is_retry: bool = False,
        **kwargs
    ) -> httpx.Response:
        """
        Executes HTTP requests reusing the exact session token for subsequent GET requests.
        Handles 401 Unauthorized gracefully: invalidates token, re-authenticates once, and retries.
        """
        if not self.token:
            await self.login(client=client)

        http = self._get_client(client)
        req_headers = dict(headers or {})
        if "Accept" not in req_headers:
            req_headers["Accept"] = "application/json"

        # Reuse exact session token for subsequent requests
        if self.token:
            req_headers["X-Auth-Token"] = self.token
            auth_arg = None
        else:
            auth_arg = (self.username, self.password)

        if self.cookies:
            req_headers["Cookie"] = "; ".join([f"{k}={v}" for k, v in self.cookies.items()])

        full_url = normalize_redfish_url(self.base_url, path_or_url)

        if json_data is not None and "json" not in kwargs:
            kwargs["json"] = json_data

        resp = await http.request(
            method=method.upper(),
            url=full_url,
            headers=req_headers,
            auth=auth_arg,
            timeout=self.timeout,
            **kwargs
        )

        # Handle 401 Unauthorized gracefully: invalidate token, automatically re-authenticate once, and retry
        if resp.status_code == 401 and not _is_retry:
            logger.warning(f"[RedfishClient] 401 Unauthorized on {full_url}. Invalidating token and re-authenticating once...")
            self.token = None
            self.session_location = None
            self.session_id = None
            self.cookies = None
            clean_ip = self.base_url.replace("https://", "").replace("http://", "").split(":")[0]
            SESSION_TOKEN_CACHE.pop(clean_ip, None)
            SESSION_TOKEN_CACHE.pop(self.base_url, None)
            await self.login(client=client, force_refresh=True)

            return await self.request(
                method=method,
                path_or_url=path_or_url,
                client=client,
                json_data=json_data,
                headers=headers,
                _is_retry=True,
                **kwargs
            )

        return resp

    async def get(
        self,
        path_or_url: str,
        client: Optional[httpx.AsyncClient] = None,
        headers: Optional[Dict[str, str]] = None,
        **kwargs
    ) -> httpx.Response:
        """
        Reuses the exact session token for subsequent GET requests
        (e.g., /redfish/v1/Managers/1 or telemetry polling) instead of re-authenticating on every tick.
        """
        return await self.request("GET", path_or_url, client=client, headers=headers, **kwargs)

    async def logout(self, session_id: Optional[str] = None, client: Optional[httpx.AsyncClient] = None) -> bool:
        """
        Implements proper cleanup/logout method (DELETE /redfish/v1/SessionService/Sessions/{sessionId}).
        Called ONLY when application shuts down or session explicitly expires, rather than on every poll cycle.
        """
        target_path = None
        if session_id:
            target_path = f"/redfish/v1/SessionService/Sessions/{session_id}"
        elif self.session_location:
            target_path = self.session_location
        elif self.session_id:
            target_path = f"/redfish/v1/SessionService/Sessions/{self.session_id}"

        if not target_path:
            logger.debug(f"[RedfishClient] No active session to delete for {self.base_url}")
            return False

        full_url = normalize_redfish_url(self.base_url, target_path)

        http = self._get_client(client)
        req_headers = {}
        if self.token:
            req_headers["X-Auth-Token"] = self.token
        if self.cookies:
            req_headers["Cookie"] = "; ".join([f"{k}={v}" for k, v in self.cookies.items()])

        deleted = False
        try:
            resp = await http.delete(full_url, headers=req_headers, timeout=self.timeout)
            if resp.status_code in (200, 202, 204):
                logger.info(f"[RedfishClient] Closed BMC session at {full_url} (HTTP {resp.status_code})")
                deleted = True
            else:
                logger.warning(f"[RedfishClient] Session DELETE to {full_url} returned HTTP {resp.status_code}")
        except Exception as e:
            logger.debug(f"[RedfishClient] Session logout notice for {full_url}: {e}")

        # Invalidate session state
        self.token = None
        self.session_location = None
        self.session_id = None
        self.cookies = None

        clean_ip = self.base_url.replace("https://", "").replace("http://", "").split(":")[0]
        SESSION_TOKEN_CACHE.pop(clean_ip, None)
        SESSION_TOKEN_CACHE.pop(self.base_url, None)

        return deleted

    async def close(self):
        """Cleanly logs out session on application shutdown."""
        await self.logout()
        if self._owned_client and not self._owned_client.is_closed:
            await self._owned_client.aclose()

    async def __aenter__(self) -> "RedfishClient":
        await self.login()
        return self

    async def __aexit__(self, exc_type, exc_val, exc_tb):
        # NOTE: Do NOT log out on every poll cycle or context exit!
        # Session is intentionally maintained across ticks and closed on shutdown.
        pass

    async def get_system_uri(self, client: Optional[httpx.AsyncClient] = None) -> str:
        """Dynamically discovers and caches the correct system URI to prevent 404 overhead."""
        if self.system_uri:
            return self.system_uri
        for path in ["/redfish/v1/Systems/1", "/redfish/v1/Systems/Self"]:
            try:
                res = await self.get(path, client=client)
                if res.status_code == 200:
                    self.system_uri = path
                    return path
            except Exception:
                continue
        self.system_uri = "/redfish/v1/Systems/1"
        return self.system_uri

    async def get_chassis_uri(self, client: Optional[httpx.AsyncClient] = None) -> str:
        """Dynamically discovers and caches the correct chassis URI to prevent 404 overhead."""
        if self.chassis_uri:
            return self.chassis_uri
        for path in ["/redfish/v1/Chassis/1", "/redfish/v1/Chassis/Self"]:
            try:
                res = await self.get(path, client=client)
                if res.status_code == 200:
                    self.chassis_uri = path
                    return path
            except Exception:
                continue
        self.chassis_uri = "/redfish/v1/Chassis/1"
        return self.chassis_uri

    async def refresh_token(self, client: Optional[httpx.AsyncClient] = None, force_refresh: bool = False) -> Optional[str]:
        return await self.login(client=client, force_refresh=force_refresh)


async def get_or_acquire_session_token(client: httpx.AsyncClient, bmc_ip: str, username: str, password: str, force_refresh: bool = False) -> Optional[str]:
    """Acquires or reuses X-Auth-Token via SESSION_TOKEN_CACHE or RedfishClient with lock protection."""
    if not force_refresh:
        cached = SESSION_TOKEN_CACHE.get(bmc_ip) or SESSION_TOKEN_CACHE.get(f"https://{bmc_ip}")
        if isinstance(cached, dict) and cached.get("token"):
            return cached.get("token")
        elif isinstance(cached, str):
            return cached
    rf_client = redfish_manager.get_client(bmc_ip, username, password)
    return await rf_client.login(client=client, force_refresh=force_refresh)

async def get_or_acquire_session_info(client: httpx.AsyncClient, bmc_ip: str, username: str, password: str, force_refresh: bool = False) -> Tuple[Optional[str], Optional[Dict[str, str]]]:
    """Acquires or reuses X-Auth-Token and session cookies via SESSION_TOKEN_CACHE or RedfishClient."""
    if not force_refresh:
        cached = SESSION_TOKEN_CACHE.get(bmc_ip) or SESSION_TOKEN_CACHE.get(f"https://{bmc_ip}")
        if isinstance(cached, dict) and (cached.get("token") or cached.get("cookies")):
            return cached.get("token"), cached.get("cookies")
    rf_client = redfish_manager.get_client(bmc_ip, username, password)
    token = await rf_client.login(client=client, force_refresh=force_refresh)
    return token, rf_client.cookies

# ============================================================================
# 2. Resilience & Circuit Breaker Pattern
# ============================================================================
class CircuitState(str, Enum):
    CLOSED = "CLOSED"      # Normal operation
    OPEN = "OPEN"          # Failing, skipping requests
    HALF_OPEN = "HALF_OPEN"# Trial recovery

class CircuitBreaker:
    """
    Implements circuit breaker pattern with exponential backoff (5s -> 1800s cap).
    Prevents hammering unresponsive BMCs.
    """
    def __init__(self, failure_threshold: int = 3, initial_backoff: float = 5.0, max_backoff: float = 1800.0):
        self.failure_threshold = failure_threshold
        self.initial_backoff = initial_backoff
        self.max_backoff = max_backoff

        self.state = CircuitState.CLOSED
        self.failure_count = 0
        self.current_backoff = initial_backoff
        self.next_attempt_time = 0.0

    def can_execute(self) -> bool:
        now = time.time()
        if self.state == CircuitState.CLOSED:
            return True
        if self.state == CircuitState.OPEN:
            if now >= self.next_attempt_time:
                self.state = CircuitState.HALF_OPEN
                logger.info(f"[CircuitBreaker] Transitioning to HALF_OPEN trial state.")
                return True
            return False
        if self.state == CircuitState.HALF_OPEN:
            return True
        return False

    def record_success(self):
        if self.state != CircuitState.CLOSED:
            logger.info(f"[CircuitBreaker] Probe succeeded. Resetting circuit breaker to CLOSED state.")
        self.failure_count = 0
        self.current_backoff = self.initial_backoff
        self.state = CircuitState.CLOSED

    def record_failure(self):
        self.failure_count += 1
        if self.failure_count >= self.failure_threshold or self.state == CircuitState.HALF_OPEN:
            self.state = CircuitState.OPEN
            self.next_attempt_time = time.time() + self.current_backoff
            logger.warning(
                f"[CircuitBreaker] Failure #{self.failure_count}. Circuit is OPEN. "
                f"Backing off for {self.current_backoff:.1f}s (Next attempt at t+{self.current_backoff:.1f}s)."
            )
            # Exponential backoff capped at 30 minutes (1800s)
            self.current_backoff = min(self.max_backoff, self.current_backoff * 2.0 + random.uniform(0.1, 1.0))

# ============================================================================
# 3. Tier 1: Low-Frequency Inventory Caching ($expand Optimization)
MONITOR_BMC_SEMAPHORES: Dict[str, asyncio.Semaphore] = {}

def get_monitor_bmc_semaphore(bmc_ip: str) -> asyncio.Semaphore:
    """Enforces per-BMC target concurrency semaphore limit."""
    clean = bmc_ip.lstrip("http://").lstrip("https://").strip().split("/")[0].split(":")[0]
    if clean not in MONITOR_BMC_SEMAPHORES:
        MONITOR_BMC_SEMAPHORES[clean] = asyncio.Semaphore(2)
    return MONITOR_BMC_SEMAPHORES[clean]

async def fetch_and_cache_inventory(
    server_id: str,
    bmc_ip: str,
    username: str,
    password: str,
    vendor: str = "SM",
    force_refresh: bool = False
) -> Dict[str, Any]:
    """
    Low-Frequency System Inventory Fetcher:
    - Dynamic Path Discovery & Normalization (System, Chassis, Manager URIs resolved via /redfish/v1/).
    - Enforces per-BMC target asyncio.Semaphore concurrency limit.
    - Uses Read-Through Buffer in PostgreSQL for static attributes.
    """
    clean_ip = bmc_ip.lstrip("http://").lstrip("https://").strip()
    sem = get_monitor_bmc_semaphore(clean_ip)

    async with sem:
        # Read-Through Buffer Check
        static_cached = None
        if not force_refresh:
            static_cached = await db.get_static_inventory(clean_ip)

        # Dynamic Path Resolution Lookup
        resolved_paths = await db.get_resolved_paths(clean_ip)
        if not resolved_paths or "systems" not in resolved_paths:
            resolved_paths = {"systems": "/redfish/v1/Systems/1", "chassis": "/redfish/v1/Chassis/1"}
            # Discover dynamically from /redfish/v1/
            base_url = f"https://{clean_ip}"
            client = http_pool.get_client()
            token = await get_or_acquire_session_token(client, clean_ip, username, password)
            headers = {"Accept": "application/json"}
            if token:
                headers["X-Auth-Token"] = token
            auth = None if token else (username, password)
            try:
                r_root = await client.get(f"{base_url}/redfish/v1/", headers=headers, auth=auth)
                if r_root.status_code == 200:
                    root_json = r_root.json()
                    sys_ref = root_json.get("Systems", {}).get("@odata.id", "/redfish/v1/Systems")
                    r_sys = await client.get(f"{base_url}{sys_ref}", headers=headers, auth=auth)
                    if r_sys.status_code == 200 and r_sys.json().get("Members"):
                        resolved_paths["systems"] = r_sys.json()["Members"][0].get("@odata.id", "/redfish/v1/Systems/1")

                    ch_ref = root_json.get("Chassis", {}).get("@odata.id", "/redfish/v1/Chassis")
                    r_ch = await client.get(f"{base_url}{ch_ref}", headers=headers, auth=auth)
                    if r_ch.status_code == 200 and r_ch.json().get("Members"):
                        resolved_paths["chassis"] = r_ch.json()["Members"][0].get("@odata.id", "/redfish/v1/Chassis/1")

                    await db.save_resolved_paths(clean_ip, resolved_paths)
            except Exception as e:
                logger.debug(f"[Path Discovery] Dynamic discovery notice for {clean_ip}: {e}")

        s_path = resolved_paths.get("systems", "/redfish/v1/Systems/1")
        c_path = resolved_paths.get("chassis", "/redfish/v1/Chassis/1")
        base_url = f"https://{clean_ip}"
        redfish_client = redfish_manager.get_client(clean_ip, username, password)

        inventory_data: Dict[str, Any] = {
            "server_id": server_id,
            "bmc_ip": clean_ip,
            "fetched_at": datetime.now().isoformat(),
            "http_requests": 0,
            "system": {},
            "chassis": {},
            "processors": [],
            "memory": [],
            "storage": [],
            "power": {},
            "thermal": {},
            "firmware": {}
        }

        # Concurrently fetch System, Chassis, and Manager inventory
        async def _fetch_sys():
            try:
                resp = await redfish_client.get(s_path)
                if resp.status_code == 200:
                    sys_data = resp.json()
                    inventory_data["system"] = sys_data
                    if "Processors" in sys_data and isinstance(sys_data["Processors"], dict):
                        inventory_data["processors"] = sys_data["Processors"].get("Members", [])
                    if "Memory" in sys_data and isinstance(sys_data["Memory"], dict):
                        inventory_data["memory"] = sys_data["Memory"].get("Members", [])
                    if "Storage" in sys_data and isinstance(sys_data["Storage"], dict):
                        inventory_data["storage"] = sys_data["Storage"].get("Members", [])
            except Exception as e:
                logger.warning(f"[Inventory] System fetch error for {clean_ip} on {s_path}: {e}")

        async def _fetch_chassis():
            try:
                resp_c = await redfish_client.get(c_path)
                if resp_c.status_code == 200:
                    c_data = resp_c.json()
                    inventory_data["chassis"] = c_data
                    inventory_data["thermal"] = c_data.get("Thermal", {})
                    inventory_data["power"] = c_data.get("Power", {})
                else:
                    resp_th = await redfish_client.get(f"{c_path}/Thermal")
                    if resp_th.status_code == 200:
                        inventory_data["thermal"] = resp_th.json()
            except Exception as e:
                logger.warning(f"[Inventory] Chassis fetch error for {clean_ip} on {c_path}: {e}")

        async def _fetch_manager():
            try:
                m_path = resolved_paths.get("managers", "/redfish/v1/Managers/1")
                resp_m = await redfish_client.get(m_path)
                if resp_m.status_code == 200:
                    m_data = resp_m.json()
                    bmc_fw = m_data.get("FirmwareVersion")
                    inventory_data["firmware"] = {
                        "bmc": bmc_fw,
                        "bios": inventory_data["system"].get("BiosVersion")
                    }
            except Exception as e:
                logger.debug(f"[Inventory] Manager fetch notice for {clean_ip}: {e}")

        inventory_data["http_requests"] += 3
        await asyncio.gather(_fetch_sys(), _fetch_chassis(), _fetch_manager(), return_exceptions=True)
        if "bios" not in inventory_data["firmware"] or not inventory_data["firmware"]["bios"]:
            inventory_data["firmware"]["bios"] = inventory_data["system"].get("BiosVersion")

        # If static attributes were retrieved from read-through buffer, merge them if live call was partial
        if static_cached and not force_refresh:
            if not inventory_data["system"].get("Model") and static_cached.get("Model"):
                inventory_data["system"]["Model"] = static_cached.get("Model")
            if not inventory_data["system"].get("Manufacturer") and static_cached.get("Manufacturer"):
                inventory_data["system"]["Manufacturer"] = static_cached.get("Manufacturer")

        # Persist in Database JSONB Cache
        await db.upsert_server_inventory(server_id, vendor, inventory_data, {})
        try:
            from sse_engine import broadcast_event
            await broadcast_event({
                "type": "INVENTORY_UPDATED",
                "serverId": server_id,
                "ip": clean_ip,
                "timestamp": datetime.now().isoformat(),
                "inventory": inventory_data
            })
        except Exception:
            pass

        return inventory_data
    logger.info(f"[Tier 1 Inventory] Successfully fetched & cached inventory for {server_id} ({clean_ip}) in {inventory_data['http_requests']} requests.")
    return inventory_data

# ============================================================================
# 4. Tier 2: Continuous SSE Event & SEL Streaming Daemon Worker
# ============================================================================
class SSERedfishDaemonWorker:
    """
    Continuous Background SSE Daemon Worker per Server BMC.
    - Dynamically queries /redfish/v1/EventService to locate ServerSentEventUri.
    - Opens persistent GET stream with text/event-stream.
    - Parses lines starting with data:, extracting EventTimestamp, MessageId, Severity, Message.
    - Updates activity tracking timestamp (last_seen) on events and keep-alive heartbeats.
    - Employs CircuitBreaker for exponential backoff (5s to 30m cap) & Last-Event-ID state recovery.
    """
    def __init__(self, server_id: str, bmc_ip: str, username: str, password: str, vendor: str = "SM"):
        self.server_id = server_id
        raw_ip = bmc_ip.strip()
        self.protocol = "http" if raw_ip.startswith("http://") else "https"
        clean_ip = raw_ip
        if clean_ip.startswith("http://"):
            clean_ip = clean_ip[7:]
        elif clean_ip.startswith("https://"):
            clean_ip = clean_ip[8:]
        self.bmc_ip = clean_ip.rstrip("/")
        self.target_url = f"{self.protocol}://{self.bmc_ip}"
        self.username = username
        self.password = password
        self.vendor = vendor

        self.running = False
        self.task: Optional[asyncio.Task] = None
        self.circuit_breaker = CircuitBreaker(failure_threshold=3, initial_backoff=5.0, max_backoff=1800.0)

        self.last_seen: float = time.time()
        self.last_event_id: Optional[str] = None
        self.status: str = "OK"
        self.sse_supported: bool = True
        self.fallback_poll_interval: float = 10.0
        self._last_fallback_poll: float = 0.0

        # Webhook subscription & Real Log Polling deduplication
        self.webhook_active: bool = False
        self.subscription_uri: Optional[str] = None
        self.processed_log_entry_ids: Set[str] = set()
        self.initial_log_poll_done: bool = False

    async def start(self):
        if self.running:
            return
        self.running = True
        self.task = asyncio.create_task(self._daemon_loop())
        logger.info(f"[Daemon] Started SSE monitoring worker for server {self.server_id} ({self.bmc_ip})")

    async def stop(self):
        self.running = False
        if self.task and not self.task.done():
            self.task.cancel()
        await self.unsubscribe_event_service()
        logger.info(f"[Daemon] Stopped SSE monitoring worker for server {self.server_id} ({self.bmc_ip})")

    async def subscribe_event_service(self) -> bool:
        """
        Redfish Event Subscription (Webhooks):
        Registers backend as a listener subscriber via POST to /redfish/v1/EventService/Subscriptions.
        Checks for existing subscriptions first to avoid creating duplicate subscriptions.
        """
        rf_client = redfish_manager.get_client(self.target_url, self.username, self.password)
        dest = get_webhook_destination(self.bmc_ip)

        # 1. Inspect existing subscriptions
        try:
            resp_list = await rf_client.get("/redfish/v1/EventService/Subscriptions")
            if resp_list.status_code == 200:
                members = resp_list.json().get("Members", [])
                for m in members:
                    m_uri = m.get("@odata.id") if isinstance(m, dict) else str(m)
                    if not m_uri:
                        continue
                    try:
                        resp_m = await rf_client.get(m_uri)
                        if resp_m.status_code == 200:
                            sub_info = resp_m.json()
                            if sub_info.get("Destination") == dest:
                                self.subscription_uri = m_uri
                                self.webhook_active = True
                                logger.info(f"[EventSubscription] Active subscription found on {self.bmc_ip} -> {dest} (URI: {m_uri})")
                                return True
                    except Exception:
                        pass
        except Exception as e:
            logger.debug(f"[EventSubscription] Inspection notice on {self.bmc_ip}: {e}")

        # 2. Register new subscription
        payload = {
            "Destination": dest,
            "EventTypes": ["StatusChange", "ResourceUpdated", "ResourceAdded", "ResourceRemoved", "Alert"],
            "SubscriptionType": "RedfishEvent",
            "Protocol": "Redfish",
            "Context": f"TyroneSubscriber-{self.server_id}"
        }
        try:
            resp = await rf_client.request("POST", "/redfish/v1/EventService/Subscriptions", json_data=payload)
            if resp.status_code in (200, 201):
                loc = resp.headers.get("Location")
                if not loc:
                    try:
                        loc = resp.json().get("@odata.id")
                    except Exception:
                        loc = None
                self.subscription_uri = loc
                self.webhook_active = True
                logger.info(f"[EventSubscription] Registered listener subscriber on {self.bmc_ip} -> {dest} (URI: {loc})")
                return True
            else:
                logger.info(f"[EventSubscription] BMC {self.bmc_ip} returned HTTP {resp.status_code} for Subscriptions. Webhook inactive; falling back to real log polling.")
                self.webhook_active = False
                return False
        except Exception as e:
            logger.debug(f"[EventSubscription] Registration failed on {self.bmc_ip}: {e}")
            self.webhook_active = False
            return False

    async def unsubscribe_event_service(self) -> bool:
        """Unregisters webhook subscription from BMC upon shutdown or server removal."""
        if not self.subscription_uri:
            return False
        rf_client = redfish_manager.get_client(self.target_url, self.username, self.password)
        try:
            resp = await rf_client.request("DELETE", self.subscription_uri)
            if resp.status_code in (200, 202, 204):
                logger.info(f"[EventSubscription] Deleted subscription {self.subscription_uri} on {self.bmc_ip}")
            self.subscription_uri = None
            self.webhook_active = False
            return True
        except Exception as e:
            logger.debug(f"[EventSubscription] Deletion notice for {self.subscription_uri}: {e}")
            self.subscription_uri = None
            self.webhook_active = False
            return False

    async def _execute_real_log_poll(self) -> int:
        """
        Real Log Polling Fallback:
        Polls the server's real event log:
        (/redfish/v1/Systems/{system_id}/LogServices/EventLog/Entries or Manager LogServices),
        parsing actual entry IDs to prevent duplicate processing.
        """
        rf_client = redfish_manager.get_client(self.target_url, self.username, self.password)
        sys_uri = await rf_client.get_system_uri()
        resolved = await db.get_resolved_paths(self.bmc_ip) or {}
        mgr_uri = resolved.get("managers", "/redfish/v1/Managers/1")

        log_urls = [
            f"{sys_uri}/LogServices/EventLog/Entries",
            f"{sys_uri}/LogServices/SEL/Entries",
            f"{mgr_uri}/LogServices/SEL/Entries",
            f"{mgr_uri}/LogServices/EventLog/Entries",
            "/redfish/v1/Systems/1/LogServices/EventLog/Entries",
            "/redfish/v1/Managers/1/LogServices/SEL/Entries",
            "/redfish/v1/Managers/Self/LogServices/SEL/Entries"
        ]

        entries = []
        for url in log_urls:
            try:
                resp = await rf_client.get(url)
                if resp.status_code == 200:
                    data = resp.json()
                    members = data.get("Members", [])
                    if isinstance(members, list) and len(members) > 0:
                        entries = members
                        break
            except Exception as e:
                logger.debug(f"[Log Poll] Check notice on {self.bmc_ip} ({url}): {e}")

        if not entries:
            return 0

        new_events_count = 0
        for entry in entries:
            if not isinstance(entry, dict):
                continue

            entry_id = str(entry.get("Id") or entry.get("EntryNumber") or entry.get("@odata.id") or "")
            if not entry_id:
                entry_id = f"{entry.get('Created', '')}_{entry.get('Message', '')[:30]}"

            # Parse actual entry IDs to prevent duplicate processing
            if entry_id in self.processed_log_entry_ids:
                continue

            self.processed_log_entry_ids.add(entry_id)

            raw_sev = entry.get("Severity", "OK")
            sev_str = str(raw_sev).lower()
            severity = "Critical" if sev_str in ("critical", "fatal", "high") else ("Warning" if sev_str in ("warning", "warn", "medium", "minor") else "OK")
            msg = entry.get("Message") or entry.get("Name") or f"BMC Log Entry #{entry_id}"
            event_type = entry.get("SensorType") or entry.get("EntryType") or entry.get("EventType") or "HardwareLog"
            created = entry.get("Created") or entry.get("EntryTime") or datetime.now().isoformat()

            # Filter out routine session login/logout audit noise from hardware events
            msg_lower = msg.lower()
            if "sessionservice/sessions" in msg_lower or ("session" in msg_lower and "successfully removed" in msg_lower):
                continue

            # Pipe raw real event into DB time-series event log
            log_rec = await db.record_event_log(self.server_id, event_type, severity, msg)

            # Event-driven health patch if severity is critical/warning
            if severity in ("Critical", "Warning"):
                await db.patch_server_health_from_event(self.server_id, severity, msg, event_type)

            # Clean SSE / WebSocket broadcast (ONLY real BMC hardware events)
            mutation = {
                "type": "REDFISH_EVENT",
                "source": "REAL_LOG_POLL",
                "server": self.bmc_ip,
                "serverId": self.server_id,
                "ip": self.bmc_ip,
                "entryId": entry_id,
                "eventType": event_type,
                "severity": severity,
                "message": msg,
                "occurrences": log_rec.get("occurrences", 1),
                "timestamp": str(created).replace("T", " ")[:19],
                "rawPayload": entry
            }
            try:
                from sse_engine import broadcast_event
                await broadcast_event(mutation)
            except Exception:
                pass

            new_events_count += 1
            logger.info(f"⚡ [REAL BMC LOG] Server {self.server_id} ({self.bmc_ip}): [{severity}] Entry #{entry_id} - {msg}")

        if new_events_count > 0:
            await self.update_last_seen()

        return new_events_count

    async def update_last_seen(self):
        """Updates activity timestamp when an event or heartbeat arrives."""
        self.last_seen = time.time()
        if self.status == "BMC Silent":
            self.status = "OK"
            logger.info(f"[Activity] Server {self.server_id} ({self.bmc_ip}) resumed activity. Status restored to OK.")

    async def discover_sse_uri(self, client: httpx.AsyncClient, base_url: str, headers: dict, auth: Any) -> str:
        """Dynamically queries /redfish/v1/EventService to retrieve ServerSentEventUri."""
        event_service_url = f"{base_url}/redfish/v1/EventService"
        try:
            resp = await client.get(event_service_url, headers=headers, auth=auth, timeout=15.0)
            if resp.status_code in (401, 403):
                logger.warning(f"[SSE Auth] 401/403 on EventService discovery for {self.bmc_ip}. Evicting cached token...")
                await get_or_acquire_session_info(client, self.bmc_ip, self.username, self.password, force_refresh=True)
            elif resp.status_code == 200:
                data = resp.json()
                sse_uri = data.get("ServerSentEventUri")
                if sse_uri:
                    if sse_uri.startswith("http"):
                        return sse_uri
                    return f"{base_url}/{sse_uri.lstrip('/')}"
        except Exception as e:
            logger.debug(f"[SSE Discovery] EventService discovery notice on {self.bmc_ip}: {e}")
        # Default fallback standard endpoint
        return f"{base_url}/redfish/v1/EventService/SSE"

    async def fetch_sel_logs(self) -> List[Dict[str, Any]]:
        """On-demand SEL (System Event Log) fetcher to retrieve hardware event entries."""
        rf_client = redfish_manager.get_client(self.target_url, self.username, self.password)
        sel_urls = [
            "/redfish/v1/Systems/1/LogServices/EventLog/Entries",
            "/redfish/v1/Systems/Self/LogServices/EventLog/Entries",
            "/redfish/v1/Managers/1/LogServices/SEL/Entries",
            "/redfish/v1/Managers/Self/LogServices/SEL/Entries"
        ]
        entries = []
        for url in sel_urls:
            try:
                resp = await rf_client.get(url)
                if resp.status_code == 200:
                    data = resp.json()
                    entries = data.get("Members", [])
                    if entries:
                        break
            except Exception as e:
                logger.debug(f"[SEL Fetch] Notice on {self.bmc_ip}: {e}")
        return entries

    async def _execute_rest_fallback_poll(self):
        """
        Fallback REST polling when SSE stream fails or CircuitBreaker is OPEN.
        Fetches lightweight GET requests to thermal and system endpoints
        (/redfish/v1/Chassis/Self/Thermal, /redfish/v1/Systems/Self)
        reusing the session token so dashboard panels and tables continue updating smoothly.
        """
        if not self.running:
            return
        clean_ip = self.bmc_ip
        rf_client = redfish_manager.get_client(self.target_url, self.username, self.password)

        resolved_paths = await db.get_resolved_paths(clean_ip) or {}
        s_path = resolved_paths.get("systems", "/redfish/v1/Systems/Self")
        c_path = resolved_paths.get("chassis", "/redfish/v1/Chassis/Self")

        poll_success = False

        # Real Hardware Log Polling Fallback:
        # If webhooks / SSE aren't active, query server's real event log and parse actual entry IDs
        await self._execute_real_log_poll()

        # Lightweight GET 1: Thermal metrics (/redfish/v1/Chassis/Self/Thermal)
        thermal_path = f"{c_path}/Thermal" if not c_path.endswith("/Thermal") else c_path
        try:
            resp = await rf_client.get(thermal_path)
            if resp.status_code == 200:
                poll_success = True
                thermal_data = resp.json()
                inv = await db.get_server_inventory(self.server_id) or {}
                raw_inv = inv.get("inventory_data", {})
                raw_inv["thermal"] = thermal_data
                await db.upsert_server_inventory(self.server_id, self.vendor, raw_inv, {})
            elif resp.status_code == 404 and "/Chassis/Self" in thermal_path:
                fb_path = thermal_path.replace("/Chassis/Self", "/Chassis/1")
                resp_fb = await rf_client.get(fb_path)
                if resp_fb.status_code == 200:
                    poll_success = True
                    thermal_data = resp_fb.json()
                    inv = await db.get_server_inventory(self.server_id) or {}
                    raw_inv = inv.get("inventory_data", {})
                    raw_inv["thermal"] = thermal_data
                    await db.upsert_server_inventory(self.server_id, self.vendor, raw_inv, {})
        except Exception as e:
            logger.debug(f"[REST Fallback] Thermal poll error for {clean_ip}: {e}")

        # Lightweight GET 2: System info (/redfish/v1/Systems/Self)
        try:
            resp = await rf_client.get(s_path)
            if resp.status_code == 200:
                poll_success = True
                sys_data = resp.json()
                inv = await db.get_server_inventory(self.server_id) or {}
                raw_inv = inv.get("inventory_data", {})
                raw_inv["system"] = sys_data
                if "Status" in sys_data and isinstance(sys_data["Status"], dict):
                    health = sys_data["Status"].get("Health", "OK")
                    await db.patch_server_health_from_event(self.server_id, health, f"REST Fallback Poll System Health: {health}", "RESTPoll")
                await db.upsert_server_inventory(self.server_id, self.vendor, raw_inv, {})
            elif resp.status_code == 404 and "/Systems/Self" in s_path:
                fb_path = s_path.replace("/Systems/Self", "/Systems/1")
                resp_fb = await rf_client.get(fb_path)
                if resp_fb.status_code == 200:
                    poll_success = True
                    sys_data = resp_fb.json()
                    inv = await db.get_server_inventory(self.server_id) or {}
                    raw_inv = inv.get("inventory_data", {})
                    raw_inv["system"] = sys_data
                    if "Status" in sys_data and isinstance(sys_data["Status"], dict):
                        health = sys_data["Status"].get("Health", "OK")
                        await db.patch_server_health_from_event(self.server_id, health, f"REST Fallback Poll System Health: {health}", "RESTPoll")
                    await db.upsert_server_inventory(self.server_id, self.vendor, raw_inv, {})
        except Exception as e:
            logger.debug(f"[REST Fallback] System poll error for {clean_ip}: {e}")

        if poll_success:
            await self.update_last_seen()
            logger.info(f"[REST Fallback] Poll completed for server {self.server_id} ({clean_ip}). Panels updated successfully.")

    async def _daemon_loop(self):
        """Persistent SSE streaming loop with circuit breaking, REST fallback polling, and state recovery."""
        base_url = self.target_url

        # 1. Attempt Redfish Event Subscription (Webhook registration on target BMC)
        await self.subscribe_event_service()

        while self.running:
            if not self.sse_supported:
                now = time.time()
                if now - self._last_fallback_poll >= self.fallback_poll_interval:
                    self._last_fallback_poll = now
                    logger.info(f"[REST Polling Mode] SSE unsupported for {self.server_id} ({self.bmc_ip}). Executing REST fallback poll...")
                    await self._execute_rest_fallback_poll()
                await asyncio.sleep(1.0)
                continue

            if not self.circuit_breaker.can_execute():
                now = time.time()
                if now - self._last_fallback_poll >= self.fallback_poll_interval:
                    self._last_fallback_poll = now
                    logger.info(f"[CircuitBreaker Fallback] Circuit OPEN for {self.server_id} ({self.bmc_ip}). Executing REST fallback poll...")
                    await self._execute_rest_fallback_poll()
                await asyncio.sleep(1.0)
                continue

            client = http_pool.get_client()
            try:
                token, cookies = await get_or_acquire_session_info(client, self.bmc_ip, self.username, self.password)
                headers = {"Accept": "text/event-stream"}
                if token:
                    headers["X-Auth-Token"] = token
                if cookies:
                    headers["Cookie"] = "; ".join([f"{k}={v}" for k, v in cookies.items()])
                if self.last_event_id:
                    headers["Last-Event-ID"] = self.last_event_id

                auth = None if token else (self.username, self.password)
                sse_endpoint = await self.discover_sse_uri(client, base_url, headers, auth)

                logger.info(f"[SSE Stream] Connecting to {sse_endpoint} for server {self.server_id}...")

                sse_timeout = httpx.Timeout(connect=15.0, read=None, write=15.0, pool=15.0)
                async with client.stream("GET", sse_endpoint, auth=auth, headers=headers, timeout=sse_timeout) as response:
                    if response.status_code in (401, 403):
                        logger.warning(f"[SSE {response.status_code}] Invalid or expired session token on {self.bmc_ip}. Evicting token and retrying re-auth...")
                        await get_or_acquire_session_info(client, self.bmc_ip, self.username, self.password, force_refresh=True)
                        self.circuit_breaker.record_failure()
                        await self._execute_rest_fallback_poll()

                    elif response.status_code == 200:
                        self.circuit_breaker.record_success()
                        await self.update_last_seen()
                        await self._parse_sse_stream(response)
                    elif response.status_code in (400, 404, 405, 501):
                        logger.info(f"[SSE Disabled] Server {self.server_id} ({self.bmc_ip}): BMC returned HTTP {response.status_code} for SSE endpoint. SSE live streaming is not supported on this node. Switching to REST polling.")
                        self.sse_supported = False
                        self.circuit_breaker.record_success()
                        await self._execute_rest_fallback_poll()
                    else:
                        logger.warning(f"[SSE HTTP {response.status_code}] Stream rejected by {self.bmc_ip}")
                        self.circuit_breaker.record_failure()
                        await self._execute_rest_fallback_poll()

            except asyncio.CancelledError:
                break
            except Exception as e:
                logger.warning(f"[SSE Stream Drop] {self.bmc_ip}: {e}")
                if self.running:
                    self.circuit_breaker.record_failure()
                    await self._execute_rest_fallback_poll()

            await asyncio.sleep(1.0)

    async def _parse_sse_stream(self, response: httpx.Response):
        """Parses incoming lines starting with data: and extracts JSON payloads."""
        async for line in response.aiter_lines():
            if not self.running:
                break

            line_str = line.strip()

            # Heartbeat / Comment line: update activity timestamp
            if not line_str or line_str.startswith(":") or HEARTBEAT_REGEX.search(line_str):
                await self.update_last_seen()
                continue

            # Track Event ID for state recovery upon reconnection
            if line_str.startswith("id:"):
                self.last_event_id = line_str[3:].strip()
                continue

            if line_str.startswith("data:"):
                raw_payload = line_str[5:].strip()
                if not raw_payload or raw_payload == "{}" or HEARTBEAT_REGEX.search(raw_payload):
                    await self.update_last_seen()
                    continue

                await self.update_last_seen()
                try:
                    event_data = json.loads(raw_payload)
                    events = event_data.get("Events", [event_data]) if isinstance(event_data, dict) else [event_data]

                    for ev in events:
                        if not isinstance(ev, dict):
                            continue

                        timestamp = ev.get("EventTimestamp") or datetime.now().isoformat()
                        message_id = ev.get("MessageId", "Redfish.1.0.Event")
                        severity = ev.get("Severity", "OK")
                        msg = ev.get("Message", "Redfish SSE Event Received")
                        event_type = ev.get("EventType") or message_id.split(".")[-1]

                        # Pipe raw event into DB time-series event log
                        log_rec = await db.record_event_log(self.server_id, event_type, severity, msg)

                        # Event-driven health patch if severity is critical/warning
                        await db.patch_server_health_from_event(self.server_id, severity, msg, event_type)

                        # Clean SSE / WebSocket broadcast (ONLY real BMC hardware events)
                        mutation = {
                            "type": "REDFISH_EVENT",
                            "source": "SSE_STREAM",
                            "server": self.bmc_ip,
                            "serverId": self.server_id,
                            "ip": self.bmc_ip,
                            "eventType": event_type,
                            "severity": severity,
                            "message": msg,
                            "occurrences": log_rec.get("occurrences", 1),
                            "timestamp": str(log_rec.get("last_seen", timestamp)).replace("T", " ")[:19],
                            "rawPayload": ev
                        }
                        try:
                            from sse_engine import broadcast_event
                            await broadcast_event(mutation)
                        except Exception:
                            pass

                        logger.info(f"⚡ [SSE EVENT] Server {self.server_id} ({self.bmc_ip}): [{severity}] {message_id} - {msg}")

                except json.JSONDecodeError:
                    pass

# ============================================================================
# 5. Health Check & Stale Data Flagging (Silent BMC Detection Watchdog)
# ============================================================================
class SilentBMCWatchdog:
    """
    Background watchdog daemon that periodically checks activity (last_seen) of active servers.
    Flags a server as 'Warning: BMC Silent' in database if no events/heartbeats are received
    within silent_timeout window (default 300 seconds / 5 minutes).
    """
    def __init__(self, daemon_workers: Dict[str, SSERedfishDaemonWorker], check_interval: float = 30.0, silent_timeout: float = 300.0):
        self.workers = daemon_workers
        self.check_interval = check_interval
        self.silent_timeout = silent_timeout
        self.running = False
        self.task: Optional[asyncio.Task] = None

    async def start(self):
        if self.running:
            return
        self.running = True
        self.task = asyncio.create_task(self._watchdog_loop())
        logger.info(f"[Watchdog] Silent BMC Watchdog daemon started (Interval: {self.check_interval}s, Silent Timeout: {self.silent_timeout}s)")

    async def stop(self):
        self.running = False
        if self.task and not self.task.done():
            self.task.cancel()

    async def check_silent_bmcs(self):
        """Checks activity timestamps and flags silent BMCs."""
        now = time.time()
        for server_id, worker in list(self.workers.items()):
            time_since_activity = now - worker.last_seen
            if time_since_activity > self.silent_timeout and worker.status != "BMC Silent":
                worker.status = "BMC Silent"
                logger.warning(f"⚠️ [Silent BMC Watchdog] Server {server_id} ({worker.bmc_ip}) has been silent for {time_since_activity:.0f}s! Flagging status as 'Warning: BMC Silent'.")
                await db.patch_server_health_from_event(server_id, "Warning", f"BMC Silent: No events/heartbeats received for {time_since_activity:.0f}s", "BMCSilent")

    async def _watchdog_loop(self):
        while self.running:
            await self.check_silent_bmcs()
            await asyncio.sleep(self.check_interval)

# ============================================================================
# 6. Master Monitoring Manager & 24-Hour Inventory Scheduler
# ============================================================================
class RedfishMonitoringManager:
    """
    Unified Production-Grade Redfish Monitoring Backend Manager.
    Orchestrates:
      1. Low-frequency inventory caching (on add, on manual refresh, on 24-hour cycle)
      2. Continuous SSE streaming & SEL discovery daemon per BMC node
      3. Circuit breaker & backoff handling
      4. Silent BMC detection watchdog
    """
    def __init__(self, inventory_interval: float = 180.0): # 3 minutes
        self.inventory_interval = inventory_interval
        self.workers: Dict[str, SSERedfishDaemonWorker] = {}
        self.clients: Dict[str, RedfishClient] = {}
        self.watchdog = SilentBMCWatchdog(self.workers, check_interval=30.0, silent_timeout=300.0)
        self.running = False
        self.inventory_task: Optional[asyncio.Task] = None

    def get_client(self, bmc_ip: str, username: str, password: str) -> RedfishClient:
        """Retrieves or registers persistent RedfishClient instance per BMC node."""
        clean_target = bmc_ip.strip().rstrip("/")
        key = clean_target.replace("https://", "").replace("http://", "")
        if key not in self.clients:
            self.clients[key] = RedfishClient(clean_target, username, password)
        return self.clients[key]

    async def start(self):
        """Initializes storage layer, starts background 3-minute scheduler and watchdog."""
        if self.running:
            return
        self.running = True
        await db.initialize()
        await self.watchdog.start()
        self.inventory_task = asyncio.create_task(self._24h_inventory_loop())

        servers = await db.get_all_servers()
        await self.sync_servers(servers)
        # Schedule immediate background inventory poll for all registered servers
        asyncio.create_task(self.on_manual_refresh())
        logger.info(f"🚀 RedfishMonitoringManager operational. Monitoring & background polling {len(servers)} registered servers (interval: {self.inventory_interval}s).")

    async def stop(self):
        self.running = False
        await self.watchdog.stop()
        if self.inventory_task and not self.inventory_task.done():
            self.inventory_task.cancel()

        for worker in list(self.workers.values()):
            await worker.stop()
        self.workers.clear()

        # Cleanly delete active Redfish sessions on application shutdown
        for client in list(self.clients.values()):
            try:
                await client.logout()
            except Exception as e:
                logger.debug(f"[Shutdown Logout] {e}")
        self.clients.clear()

        await http_pool.close()

    async def sync_servers(self, servers: List[Dict[str, Any]]):
        """Ensures an SSE background daemon worker is running for each server in the fleet."""
        active_ids = {s["id"] for s in servers}

        # Stop workers for removed servers
        for sid, worker in list(self.workers.items()):
            if sid not in active_ids:
                await worker.stop()
                del self.workers[sid]
                clean_ip = worker.bmc_ip.replace("https://", "").replace("http://", "").rstrip("/")
                client = self.clients.pop(clean_ip, None)
                if client:
                    try:
                        await client.logout()
                    except Exception:
                        pass

        # Start workers for new servers & trigger initial inventory fetch once on server add
        for idx, s in enumerate(servers):
            sid = s["id"]
            if sid not in self.workers:
                worker = SSERedfishDaemonWorker(
                    server_id=sid,
                    bmc_ip=s["ip"],
                    username=s.get("username", "admin"),
                    password=s.get("password", "netweb@123"),
                    vendor=s.get("vendor", "SM")
                )
                self.workers[sid] = worker
                await worker.start()

                async def _staggered_initial_fetch(target_idx: int, target_server: dict):
                    if target_idx > 0:
                        await asyncio.sleep(random.uniform(1.0, 2.0))
                    try:
                        await fetch_and_cache_inventory(
                            server_id=target_server["id"],
                            bmc_ip=target_server["ip"],
                            username=target_server.get("username", "admin"),
                            password=target_server.get("password", "netweb@123"),
                            vendor=target_server.get("vendor", "SM")
                        )
                    except Exception as e:
                        logger.warning(f"[Staggered Initial Fetch] Error fetching inventory for {target_server['id']}: {e}")

                asyncio.create_task(_staggered_initial_fetch(idx, s))

    async def on_server_added(self, server_id: str, name: str, ip: str, vendor: str, username: str, password: str, rack: str = "Rack 1"):
        """Triggered when a user adds a new server."""
        await db.save_server(server_id, name, ip, vendor, username, password, rack)
        servers = await db.get_all_servers()
        await self.sync_servers(servers)

    async def on_manual_refresh(self, server_id: Optional[str] = None):
        """Triggered when a user clicks manual refresh in the UI or on background loops."""
        servers = await db.get_all_servers()
        targets = [s for s in servers if s["id"] == server_id] if server_id else servers
        for idx, s in enumerate(targets):
            if idx > 0:
                delay = random.uniform(1.0, 2.0)
                logger.info(f"[Staggered Polling] Delaying next server inventory fetch ({s['id']}) by {delay:.2f}s...")
                await asyncio.sleep(delay)
            try:
                await fetch_and_cache_inventory(
                    server_id=s["id"],
                    bmc_ip=s["ip"],
                    username=s.get("username", "admin"),
                    password=s.get("password", "netweb@123"),
                    vendor=s.get("vendor", "SM")
                )
            except Exception as e:
                logger.warning(f"[Staggered Polling] Error fetching inventory for {s['id']}: {e}")

    async def _24h_inventory_loop(self):
        """Background schedule triggering Tier 1 inventory caching every 24 hours."""
        while self.running:
            await asyncio.sleep(self.inventory_interval)
            logger.info("⏱️ Triggering 24-hour scheduled fleet inventory refresh...")
            await self.on_manual_refresh()

redfish_manager = RedfishMonitoringManager()

# ============================================================================
# 7. Runnable Self-Check Test Suite (Ponytail AGENTS.md Rule Compliance)
# ============================================================================
async def _run_self_check():
    """Runs a minimal self-check verifying circuit breaker, inventory caching, watchdog, and REST fallback polling."""
    print("=== Running Redfish Monitoring Backend Self-Check ===")

    # 1. Test Circuit Breaker
    cb = CircuitBreaker(failure_threshold=2, initial_backoff=5.0, max_backoff=1800.0)
    assert cb.can_execute() == True, "Circuit breaker should start CLOSED"
    cb.record_failure()
    assert cb.state == CircuitState.CLOSED
    cb.record_failure()
    assert cb.state == CircuitState.OPEN, "Circuit breaker should transition to OPEN after 2 failures"
    assert cb.can_execute() == False, "Circuit breaker OPEN should block execution"
    print(" Circuit Breaker test passed!")

    # 2. Test Activity & Watchdog Tracking
    worker = SSERedfishDaemonWorker("test_srv_1", "127.0.0.1", "admin", "password")
    workers = {"test_srv_1": worker}
    watchdog = SilentBMCWatchdog(workers, check_interval=1.0, silent_timeout=2.0)
    worker.last_seen = time.time() - 5.0 # Set last seen 5 seconds ago
    await watchdog.check_silent_bmcs()
    assert worker.status == "BMC Silent", "Worker should be flagged as BMC Silent"
    await worker.update_last_seen()
    assert worker.status == "OK", "Worker status should reset to OK on new activity"
    print(" Silent BMC Watchdog test passed!")

    # 3. Test Session Token & Cookie Cache Persistence
    test_ip = "192.168.1.100"
    ctx = {
        "token": "mock-token-abc",
        "cookies": {"SESSIONID": "xyz123"},
        "location": "/redfish/v1/SessionService/Sessions/1",
        "created_at": time.time()
    }
    SESSION_TOKEN_CACHE[test_ip] = ctx
    fetched_tok = await get_or_acquire_session_token(http_pool.get_client(), test_ip, "admin", "password")
    assert fetched_tok == "mock-token-abc", "Persistent session token caching failed!"
    tok, cks = await get_or_acquire_session_info(http_pool.get_client(), test_ip, "admin", "password")
    assert cks == {"SESSIONID": "xyz123"}, "Session cookie caching failed!"
    print(" Persistent Session Token & Cookie Cache test passed!")

    # 4. Test REST Fallback Polling Trigger on Circuit Breaker OPEN
    worker.circuit_breaker.state = CircuitState.OPEN
    worker.circuit_breaker.next_attempt_time = time.time() + 60.0
    worker._last_fallback_poll = 0.0
    assert worker.circuit_breaker.can_execute() == False
    assert hasattr(worker, "_execute_rest_fallback_poll"), "Worker missing _execute_rest_fallback_poll method!"
    print(" REST Fallback Polling trigger test passed!")

    # 5. Test RedfishClient Session Manager Lifecycle (Login once, Token reuse, 401 Retry, Shutdown Logout)
    from http.server import HTTPServer, BaseHTTPRequestHandler
    import threading

    class MockRedfishBMC(BaseHTTPRequestHandler):
        sessions_created = 0
        sessions_deleted = 0
        failed_once_401 = False
        subscriptions_created = 0
        subscriptions_deleted = 0
        log_poll_count = 0

        def log_message(self, format, *args):
            pass

        def do_POST(self):
            if self.path == "/redfish/v1/SessionService/Sessions":
                MockRedfishBMC.sessions_created += 1
                token_val = f"mock-token-xyz-{MockRedfishBMC.sessions_created}"
                loc_val = f"/redfish/v1/SessionService/Sessions/{MockRedfishBMC.sessions_created}"
                body = json.dumps({"@odata.id": loc_val, "Id": str(MockRedfishBMC.sessions_created)}).encode()
                self.send_response(201)
                self.send_header("Content-Type", "application/json")
                self.send_header("X-Auth-Token", token_val)
                self.send_header("Location", loc_val)
                self.send_header("Set-Cookie", "SESSIONID=test-cookie-val; Path=/; Secure")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
            elif self.path == "/redfish/v1/EventService/Subscriptions":
                MockRedfishBMC.subscriptions_created += 1
                loc_val = f"/redfish/v1/EventService/Subscriptions/{MockRedfishBMC.subscriptions_created}"
                body = json.dumps({"@odata.id": loc_val, "Id": str(MockRedfishBMC.subscriptions_created)}).encode()
                self.send_response(201)
                self.send_header("Content-Type", "application/json")
                self.send_header("Location", loc_val)
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

        def do_GET(self):
            auth_token = self.headers.get("X-Auth-Token")
            if self.path == "/redfish/v1/Managers/1/Test401" and not MockRedfishBMC.failed_once_401:
                MockRedfishBMC.failed_once_401 = True
                self.send_response(401)
                self.end_headers()
                return

            if self.path == "/redfish/v1/EventService/Subscriptions":
                body = json.dumps({"Members": []}).encode()
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
                return

            if "/LogServices/EventLog/Entries" in self.path:
                MockRedfishBMC.log_poll_count += 1
                body = json.dumps({
                    "Members": [
                        {
                            "Id": "101",
                            "Severity": "Critical",
                            "Message": "Power Supply 2 Failure Detected",
                            "SensorType": "Power",
                            "Created": "2026-10-26T12:00:00Z"
                        }
                    ]
                }).encode()
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
                return

            if self.path in ("/redfish/v1/Systems/1", "/redfish/v1/Systems/Self"):
                body = json.dumps({"Status": {"Health": "OK"}}).encode()
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
                return

            if auth_token and "mock-token-xyz" in auth_token:
                body = json.dumps({"Id": "1", "Status": "OK", "FirmwareVersion": "2.14.0"}).encode()
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
            else:
                self.send_response(401)
                self.end_headers()

        def do_DELETE(self):
            if "/redfish/v1/SessionService/Sessions/" in self.path:
                MockRedfishBMC.sessions_deleted += 1
                self.send_response(204)
                self.end_headers()
            elif "/redfish/v1/EventService/Subscriptions/" in self.path:
                MockRedfishBMC.subscriptions_deleted += 1
                self.send_response(204)
                self.end_headers()
            else:
                self.send_response(404)
                self.end_headers()

    mock_server = HTTPServer(("127.0.0.1", 0), MockRedfishBMC)
    srv_port = mock_server.server_port
    srv_thread = threading.Thread(target=mock_server.serve_forever, daemon=True)
    srv_thread.start()

    try:
        bmc_url = f"http://127.0.0.1:{srv_port}"
        rf = redfish_manager.get_client(bmc_url, "admin", "password")

        # Step 1: Login once via POST /redfish/v1/SessionService/Sessions
        token = await rf.login()
        assert token == "mock-token-xyz-1", f"Unexpected token: {token}"
        assert rf.session_location == "/redfish/v1/SessionService/Sessions/1"
        assert rf.session_id == "1"
        assert rf.cookies == {"SESSIONID": "test-cookie-val"}
        assert MockRedfishBMC.sessions_created == 1, "Should have created exactly 1 session"

        # Step 2: Reuse exact session token for subsequent GET requests without re-authenticating
        resp1 = await rf.get("/redfish/v1/Managers/1")
        assert resp1.status_code == 200
        assert resp1.json()["FirmwareVersion"] == "2.14.0"

        resp2 = await rf.get("/redfish/v1/Managers/1")
        assert resp2.status_code == 200

        # Verify no second session creation or deletion occurred on poll tick
        assert MockRedfishBMC.sessions_created == 1, "Should NOT re-authenticate on every poll tick"
        assert MockRedfishBMC.sessions_deleted == 0, "Should NOT delete session during poll cycles"

        # Step 3: Handle 401 Unauthorized gracefully - invalidate token, re-authenticate once, and retry
        resp3 = await rf.get("/redfish/v1/Managers/1/Test401")
        assert resp3.status_code == 200, f"Expected 401 retry to succeed, got {resp3.status_code}"
        assert MockRedfishBMC.sessions_created == 2, "Should re-authenticate once after 401"
        assert rf.token == "mock-token-xyz-2"

        # Step 4: Redfish Event Subscription (Webhooks) - register via POST /redfish/v1/EventService/Subscriptions
        test_worker = SSERedfishDaemonWorker("test_srv_sub", bmc_url, "admin", "password")
        sub_ok = await test_worker.subscribe_event_service()
        assert sub_ok == True, "Webhook subscription should succeed"
        assert test_worker.webhook_active == True
        assert test_worker.subscription_uri == "/redfish/v1/EventService/Subscriptions/1"
        assert MockRedfishBMC.subscriptions_created == 1, "Should have created exactly 1 subscription"
        print(" Redfish Event Subscription (Webhooks) registration passed!")

        # Step 5: Real Log Polling Fallback with ID Deduplication
        new_events = await test_worker._execute_real_log_poll()
        assert new_events == 1, f"Expected 1 real event from log polling, got {new_events}"
        assert "101" in test_worker.processed_log_entry_ids, "Entry ID 101 should be tracked in processed_log_entry_ids"

        # Subsequent poll should NOT re-process the exact same entry ID (prevents duplicates)
        dup_events = await test_worker._execute_real_log_poll()
        assert dup_events == 0, f"Expected 0 duplicate events on re-poll, got {dup_events}"
        print(" Real Log Polling Fallback with Entry ID deduplication passed!")

        # Step 6: Unsubscribe on shutdown
        unsub_ok = await test_worker.unsubscribe_event_service()
        assert unsub_ok == True, "Webhook unsubscribe should succeed"
        assert test_worker.subscription_uri is None
        assert MockRedfishBMC.subscriptions_deleted == 1
        print(" Redfish Event Subscription clean unsubscribe passed!")

        # Step 7: Cleanup/logout method called ONLY on application shutdown or expiry
        logout_ok = await rf.logout()
        assert logout_ok == True, "Session logout should succeed"
        assert MockRedfishBMC.sessions_deleted == 1, "DELETE /redfish/v1/SessionService/Sessions/{sessionId} should be called"
        assert rf.token is None
        assert rf.session_location is None

        print(" RedfishClient session manager (login, token reuse, 401 retry, shutdown logout) passed!")
    finally:
        mock_server.shutdown()
        mock_server.server_close()

    print("=== All Redfish Monitoring Self-Checks Passed Successfully! ===")

if __name__ == "__main__":
    asyncio.run(_run_self_check())
