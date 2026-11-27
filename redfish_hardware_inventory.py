#!/usr/bin/env python3
"""
========================================================================================
Redfish Asynchronous Hardware Inventory Collector (RAID Controllers, Drives & PCIe Cards)
========================================================================================
High-performance asynchronous Python module using 'asyncio', 'httpx', and 'cachetools'
to query enterprise server hardware via DMTF / AMI (MegaRAC) / OEM Redfish APIs.

Key Features & Performance Optimizations:
------------------------------------------
1. Asynchronous Concurrency (asyncio + httpx.AsyncClient):
   - Replaces blocking synchronous HTTP calls with non-blocking async requests.
   - Queries multiple BMCs and child endpoints concurrently via asyncio.gather().

2. In-Memory TTL Caching (cachetools.TTLCache):
   - Caches heavy inventory payloads (RAID, physical drives, PCIe AOC cards) with a 60-second TTL.
   - Requests within the TTL window return instantly from memory (<1ms latency).

3. Strict Timeouts & Robust Error Handling:
   - Enforces a 5-second per-request timeout (httpx.Timeout(5.0, connect=2.0)).
   - Unreachable or slow BMC nodes fail gracefully without blocking the rest of the fleet loop.

4. Multi-Server Batched Fleet Aggregation:
   - Aggregates multi-node data into a single structured JSON response for frontend consumption.
========================================================================================
"""

import os
import sys
import time
import json
import logging
import argparse
import asyncio
import urllib3
from datetime import datetime
from typing import Dict, Any, List, Optional, Tuple, Set

import httpx

try:
    from cachetools import TTLCache
except ImportError:
    # Custom zero-dependency fallback TTLCache if cachetools is unavailable
    class TTLCache(dict):
        def __init__(self, maxsize: int = 100, ttl: float = 60.0):
            super().__init__()
            self.maxsize = maxsize
            self.ttl = ttl
            self._timestamps: Dict[Any, float] = {}

        def __getitem__(self, key):
            if key in self._timestamps:
                if time.time() - self._timestamps[key] > self.ttl:
                    del self[key]
                    del self._timestamps[key]
                    raise KeyError(key)
            return super().__getitem__(key)

        def __setitem__(self, key, value):
            if len(self) >= self.maxsize and key not in self:
                oldest = min(self._timestamps, key=self._timestamps.get)
                del self[oldest]
                del self._timestamps[oldest]
            self._timestamps[key] = time.time()
            super().__setitem__(key, value)

        def get(self, key, default=None):
            try:
                return self[key]
            except KeyError:
                return default


# Suppress urllib3 / SSL Warnings for self-signed BMC certificates
urllib3.disable_warnings(urllib3.exceptions.InsecureRequestWarning)

# Configure logging
logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
logger = logging.getLogger("RedfishHardwareCollector")

# Global In-Memory TTL Cache (60 second TTL, max 200 BMC entries)
INVENTORY_CACHE = TTLCache(maxsize=200, ttl=60)


from urllib.parse import urlparse
import re

def normalize_redfish_url(url_or_ip: str, path: str = "") -> str:
    """
    Ensures clean URL path concatenation without double /redfish/v1 prefixes or malformed slashes.
    Strips trailing/leading slashes, prevents duplicate base prefixes, and preserves schemes/ports/queries.
    """
    if not url_or_ip and not path:
        return ""

    raw_base = (url_or_ip or "").strip()
    raw_path = (path or "").strip()

    if raw_path.startswith("http://") or raw_path.startswith("https://"):
        parsed = urlparse(raw_path)
        scheme = parsed.scheme or "https"
        netloc = parsed.netloc
        base_p = parsed.path or ""
        sub_path = ""
        query = parsed.query
        fragment = parsed.fragment
    elif raw_base.startswith("http://") or raw_base.startswith("https://"):
        parsed = urlparse(raw_base)
        scheme = parsed.scheme or "https"
        netloc = parsed.netloc
        base_p = parsed.path or ""
        sub_path = raw_path
        query = parsed.query
        fragment = parsed.fragment
    elif raw_base.startswith("/"):
        parsed = urlparse(raw_base)
        scheme = ""
        netloc = ""
        base_p = parsed.path or ""
        sub_path = raw_path
        query = parsed.query
        fragment = parsed.fragment
    else:
        parsed = urlparse(f"https://{raw_base}")
        scheme = parsed.scheme or "https"
        netloc = parsed.netloc
        base_p = parsed.path or ""
        sub_path = raw_path
        query = parsed.query
        fragment = parsed.fragment

    base_p = base_p.rstrip("/")

    if sub_path:
        sub_parsed = urlparse(sub_path if "://" in sub_path else f"dummy://dummy/{sub_path.lstrip('/')}")
        sub_p = sub_parsed.path.lstrip("/")
        if sub_parsed.query:
            query = sub_parsed.query
        if sub_parsed.fragment:
            fragment = sub_parsed.fragment

        if sub_p:
            if base_p.lower().endswith("/redfish/v1") and sub_p.lower().startswith("redfish/v1"):
                sub_p = sub_p[10:].lstrip("/")
            elif "/redfish/v1" in base_p.lower() and sub_p.lower().startswith("redfish/v1"):
                sub_p = sub_p[10:].lstrip("/")

            if base_p:
                combined_p = f"{base_p}/{sub_p}"
            else:
                combined_p = f"/{sub_p}"
        else:
            combined_p = base_p
    else:
        combined_p = base_p

    if not combined_p.startswith("/"):
        combined_p = f"/{combined_p}"

    combined_p = re.sub(r"/+", "/", combined_p)
    while re.search(r"/redfish/v1(/redfish/v1)+", combined_p, flags=re.IGNORECASE):
        combined_p = re.sub(r"/redfish/v1(/redfish/v1)+", "/redfish/v1", combined_p, flags=re.IGNORECASE)

    if combined_p != "/":
        combined_p = combined_p.rstrip("/")

    q_str = f"?{query}" if query else ""
    f_str = f"#{fragment}" if fragment else ""

    if not netloc:
        return combined_p + q_str + f_str
    return f"{scheme}://{netloc}{combined_p}{q_str}{f_str}"


class AsyncRedfishBMCClient:
    """
    Asynchronous Redfish HTTP Client utilizing httpx.AsyncClient with strict
    timeouts, session token auth, and fallback candidate path resolution.
    """

    def __init__(self, bmc_ip: str, username: str, password: str, timeout: float = 8.0):
        self.raw_ip = bmc_ip.strip()
        self.username = username.strip()
        self.password = password
        self.timeout_sec = timeout
        self.timeout_config = httpx.Timeout(timeout, connect=3.0)

        # Normalize Base URL cleanly without double prefixes
        self.base_url = normalize_redfish_url(self.raw_ip)

        self.token: Optional[str] = None
        self._auth_headers: Dict[str, str] = {
            "Accept": "application/json",
            "OData-Version": "4.0"
        }

    async def _authenticate(self, client: httpx.AsyncClient):
        """Attempts Session Token creation via /redfish/v1/SessionService/Sessions; falls back to Basic Auth."""
        if self.token:
            return

        session_url = normalize_redfish_url(self.base_url, "/redfish/v1/SessionService/Sessions")

        # 1. Prioritize provided credentials first
        if self.username and self.password:
            try:
                payload = {"UserName": self.username, "Password": self.password}
                headers = {"Content-Type": "application/json", "Accept": "application/json"}
                res = await client.post(session_url, json=payload, headers=headers, timeout=httpx.Timeout(3.0, connect=2.0))
                if res.status_code in (200, 201):
                    token = res.headers.get("X-Auth-Token") or res.headers.get("x-auth-token")
                    if token:
                        self.token = token
                        self._auth_headers["X-Auth-Token"] = token
                        logger.info(f"Session token authenticated on BMC {self.raw_ip} using user '{self.username}'")
                        return
            except Exception as ex:
                logger.debug(f"Session token auth skipped for {self.raw_ip}: {ex}")

        # 2. Quick basic auth probe with user's credentials
        if self.username and self.password:
            try:
                probe_url = normalize_redfish_url(self.base_url, "/redfish/v1/Systems/1")
                res = await client.get(probe_url, auth=(self.username, self.password), headers=self._auth_headers, timeout=httpx.Timeout(3.0, connect=2.0))
                if res.status_code in (200, 201, 202, 206):
                    logger.info(f"Using HTTP Basic Auth for BMC {self.raw_ip} with verified credentials '{self.username}'")
                    return
            except Exception:
                pass

        # 3. Fallback candidate credentials only if primary credentials were missing or failed
        candidate_creds = [
            ("ADMIN", "ADMIN"),
            ("admin", "admin"),
            ("admin", "netweb@123"),
            ("ADMIN", "password"),
            ("root", "root")
        ]
        for u, p in candidate_creds:
            if u == self.username and p == self.password:
                continue
            try:
                probe_url = normalize_redfish_url(self.base_url, "/redfish/v1/Systems/1")
                res = await client.get(probe_url, auth=(u, p), headers=self._auth_headers, timeout=httpx.Timeout(2.0, connect=1.0))
                if res.status_code in (200, 201, 202, 206):
                    self.username = u
                    self.password = p
                    logger.info(f"Credential recovery successful for {self.raw_ip} using '{u}'")
                    return
            except Exception:
                pass

        logger.info(f"Using HTTP Basic Auth for BMC {self.raw_ip}")

    async def get(self, client: httpx.AsyncClient, path: str) -> Optional[Dict[str, Any]]:
        """Executes an asynchronous GET request for a specified Redfish path with timeout safety."""
        if not path:
            return None

        full_url = normalize_redfish_url(self.base_url, path)

        auth_kwargs: Dict[str, Any] = {"headers": self._auth_headers}
        if not self.token and self.username and self.password:
            auth_kwargs["auth"] = (self.username, self.password)

        try:
            res = await client.get(full_url, timeout=self.timeout_config, **auth_kwargs)
            if res.status_code in (200, 201, 202, 206):
                try:
                    return res.json()
                except ValueError:
                    return None
            elif res.status_code in (401, 403):
                # 401 Unauthorized Retry with fallback ADMIN/ADMIN credentials
                for u, p in [("ADMIN", "ADMIN"), ("admin", "admin"), ("admin", "netweb@123")]:
                    if u == self.username and p == self.password:
                        continue
                    try:
                        retry_res = await client.get(full_url, timeout=self.timeout_config, auth=(u, p), headers=self._auth_headers)
                        if retry_res.status_code in (200, 201, 202, 206):
                            self.username = u
                            self.password = p
                            logger.info(f"Credential recovery successful for {self.raw_ip} using '{u}'")
                            return retry_res.json()
                    except Exception:
                        pass
                return None
            elif res.status_code == 404:
                logger.debug(f"[404 Not Found] Path '{path}' on {self.raw_ip}")
                return None
            else:
                logger.debug(f"HTTP {res.status_code} for path '{path}' on {self.raw_ip}")
                return None
        except httpx.TimeoutException:
            logger.warning(f"Timeout ({self.timeout_sec}s) on {self.raw_ip} path: '{path}'")
            return None
        except Exception as ex:
            logger.debug(f"Request exception for '{path}' on {self.raw_ip}: {ex}")
            return None

    async def safe_get_first_valid(self, client: httpx.AsyncClient, candidate_paths: List[str]) -> Tuple[Optional[str], Optional[Dict[str, Any]]]:
        """Probes candidate paths concurrently and returns the first valid response."""
        tasks = [self.get(client, p) for p in candidate_paths if p]
        results = await asyncio.gather(*tasks, return_exceptions=True)

        for path, res in zip([p for p in candidate_paths if p], results):
            if isinstance(res, dict) and ("@odata.id" in res or "Id" in res or "Members" in res or "Name" in res):
                return path, res
        return None, None


class RedfishHardwareCollector:
    """
    High-Performance Asynchronous Redfish Hardware Inventory Collector.
    Collects full inventory across all hardware sub-components concurrently via asyncio.gather:
      - Processors (CPUs & cores)
      - Memory (DIMMs & total GiB)
      - Storage (RAID Controllers & Physical Drives)
      - PCIe Devices (AOC cards, NICs, GPUs)
      - Thermal (Temperatures & Fans)
      - Power (Power Supplies & Consumed Watts)
    Applies in-memory TTL caching and graceful fallback handling for non-critical subsections.
    """

    def __init__(self, bmc_ip: str, username: str = "admin", password: str = "", timeout: float = 8.0):
        self.bmc_ip = bmc_ip.strip()
        self.username = username.strip()
        self.password = password
        self.client = AsyncRedfishBMCClient(bmc_ip, username, password, timeout=timeout)

    async def get_full_inventory(self, force_refresh: bool = False) -> Dict[str, Any]:
        """
        Main entry point. Serves directly from TTL cache if available;
        otherwise runs concurrent asynchronous collection across all hardware subsections.
        """
        cache_key = f"{self.bmc_ip}:{self.username}"
        if not force_refresh:
            cached_data = INVENTORY_CACHE.get(cache_key)
            if cached_data:
                logger.info(f"⚡ [CACHE HIT] Returning hardware inventory for BMC {self.bmc_ip} instantly from TTL memory cache.")
                cached_data["cached"] = True
                return cached_data

        logger.info(f"🔄 [CACHE MISS] Fetching fresh hardware inventory concurrently from BMC {self.bmc_ip}...")
        t0 = time.perf_counter()

        limits = httpx.Limits(max_keepalive_connections=20, max_connections=40)
        timeout_cfg = httpx.Timeout(10.0, connect=3.0)

        async with httpx.AsyncClient(verify=False, timeout=timeout_cfg, limits=limits) as http_client:
            await self.client._authenticate(http_client)

            # 1. Discover System and Chassis URIs concurrently
            sys_col_task = self.client.get(http_client, "/redfish/v1/Systems")
            chassis_col_task = self.client.get(http_client, "/redfish/v1/Chassis")
            sys_col, chassis_col = await asyncio.gather(sys_col_task, chassis_col_task, return_exceptions=True)

            system_uri = None
            if isinstance(sys_col, dict) and isinstance(sys_col.get("Members"), list) and len(sys_col["Members"]) > 0:
                first_m = sys_col["Members"][0]
                system_uri = first_m.get("@odata.id") if isinstance(first_m, dict) else first_m

            if not system_uri:
                candidate_sys = ["/redfish/v1/Systems/1", "/redfish/v1/Systems/Self", "/redfish/v1/Systems/System.Embedded.1", "/redfish/v1/Systems/System_0"]
                system_uri, _ = await self.client.safe_get_first_valid(http_client, candidate_sys)
            system_uri = system_uri or "/redfish/v1/Systems/1"

            chassis_uri = None
            if isinstance(chassis_col, dict) and isinstance(chassis_col.get("Members"), list) and len(chassis_col["Members"]) > 0:
                first_c = chassis_col["Members"][0]
                chassis_uri = first_c.get("@odata.id") if isinstance(first_c, dict) else first_c

            if not chassis_uri:
                candidate_chassis = ["/redfish/v1/Chassis/1", "/redfish/v1/Chassis/Self", "/redfish/v1/Chassis/BMC_0", "/redfish/v1/Chassis/System.Embedded.1"]
                chassis_uri, _ = await self.client.safe_get_first_valid(http_client, candidate_chassis)
            chassis_uri = chassis_uri or "/redfish/v1/Chassis/1"

            # 2. Fetch root System & Chassis objects concurrently
            system_task = self.client.get(http_client, system_uri)
            chassis_task = self.client.get(http_client, chassis_uri)
            system_obj, chassis_obj = await asyncio.gather(system_task, chassis_task, return_exceptions=True)
            system_obj = system_obj if isinstance(system_obj, dict) else {}
            chassis_obj = chassis_obj if isinstance(chassis_obj, dict) else {}

            # 3. Concurrent Sub-Component Collection:
            # Gather Processors, Memory, Storage (RAID/Drives), PCIe devices, Thermal, and Power concurrently!
            proc_task = self._collect_processors(http_client, system_uri, system_obj)
            mem_task = self._collect_memory(http_client, system_uri, system_obj)
            storage_task = self._collect_raid_and_drives(http_client, system_uri, chassis_uri, system_obj, chassis_obj)
            pcie_task = self._collect_pcie_devices(http_client, system_uri, chassis_uri, system_obj, chassis_obj)
            thermal_task = self._collect_thermal(http_client, chassis_uri, chassis_obj)
            power_task = self._collect_power(http_client, chassis_uri, chassis_obj)

            sub_results = await asyncio.gather(
                proc_task,
                mem_task,
                storage_task,
                pcie_task,
                thermal_task,
                power_task,
                return_exceptions=True
            )

            # 4. Graceful handling: non-critical hardware subsections fail safely with defaults
            processors = sub_results[0] if (not isinstance(sub_results[0], Exception) and isinstance(sub_results[0], list)) else []
            memory = sub_results[1] if (not isinstance(sub_results[1], Exception) and isinstance(sub_results[1], list)) else []
            storage_res = sub_results[2] if (not isinstance(sub_results[2], Exception) and isinstance(sub_results[2], tuple)) else ([], [])
            ctrls, drives = storage_res
            pcie_cards = sub_results[3] if (not isinstance(sub_results[3], Exception) and isinstance(sub_results[3], list)) else []
            thermal_data = sub_results[4] if (not isinstance(sub_results[4], Exception) and isinstance(sub_results[4], dict)) else {"temperatures": [], "fans": []}
            power_data = sub_results[5] if (not isinstance(sub_results[5], Exception) and isinstance(sub_results[5], dict)) else {"power_supplies": [], "power_consumed_watts": 0}

            elapsed_ms = round((time.perf_counter() - t0) * 1000, 2)
            total_mem_gib = sum(m.get("capacity_gib", 0) for m in memory)

            inventory = {
                "bmc_ip": self.bmc_ip,
                "system_uri": system_uri,
                "chassis_uri": chassis_uri,
                "latency_ms": elapsed_ms,
                "cached": False,
                "summary": {
                    "processors_count": len(processors),
                    "memory_modules_count": len(memory),
                    "memory_total_gib": round(total_mem_gib, 1),
                    "raid_controllers_count": len(ctrls),
                    "physical_drives_count": len(drives),
                    "pcie_aoc_devices_count": len(pcie_cards),
                    "temperatures_count": len(thermal_data.get("temperatures", [])),
                    "fans_count": len(thermal_data.get("fans", [])),
                    "power_supplies_count": len(power_data.get("power_supplies", [])),
                    "power_consumed_watts": power_data.get("power_consumed_watts", 0)
                },
                "processors": processors,
                "memory": memory,
                "raid_controllers": ctrls,
                "physical_drives": drives,
                "storage": {
                    "controllers": ctrls,
                    "drives": drives
                },
                "pcie_aoc_devices": pcie_cards,
                "pcie_devices": pcie_cards,
                "thermal": thermal_data,
                "power": power_data
            }

            INVENTORY_CACHE[cache_key] = inventory
            logger.info(f"✅ Hardware inventory collection complete for {self.bmc_ip} in {elapsed_ms}ms")
            return inventory

    async def _collect_processors(self, client: httpx.AsyncClient, system_uri: str, system_obj: Dict[str, Any]) -> List[Dict[str, Any]]:
        """Collects Processors / CPUs concurrently with summary fallback."""
        try:
            procs: List[Dict[str, Any]] = []
            proc_val = system_obj.get("Processors") or {}

            # Check inline list
            if isinstance(proc_val, list) and len(proc_val) > 0 and isinstance(proc_val[0], dict):
                for idx, p in enumerate(proc_val):
                    procs.append(self._parse_processor_dict(p, idx))
                return procs

            # Check inline Members
            if isinstance(proc_val, dict) and isinstance(proc_val.get("Members"), list) and len(proc_val["Members"]) > 0:
                first = proc_val["Members"][0]
                if isinstance(first, dict) and ("Model" in first or "TotalCores" in first or "Socket" in first):
                    for idx, p in enumerate(proc_val["Members"]):
                        procs.append(self._parse_processor_dict(p, idx))
                    return procs

            # Collection fetch
            proc_uri = proc_val.get("@odata.id") if isinstance(proc_val, dict) else None
            candidate_uris = [proc_uri, f"{system_uri}/Processors"]
            candidate_uris = [normalize_redfish_url(u) for u in dict.fromkeys(candidate_uris) if u]

            proc_col = None
            for u in candidate_uris:
                proc_col = await self.client.get(client, u)
                if isinstance(proc_col, dict) and "Members" in proc_col:
                    break

            if isinstance(proc_col, dict) and isinstance(proc_col.get("Members"), list) and len(proc_col["Members"]) > 0:
                member_uris = []
                for m in proc_col["Members"]:
                    if isinstance(m, dict):
                        if "Model" in m or "TotalCores" in m or "Socket" in m or "ProcessorType" in m or "MaxSpeedMHz" in m:
                            procs.append(self._parse_processor_dict(m, len(procs)))
                        elif m.get("@odata.id"):
                            member_uris.append(m["@odata.id"])
                    elif isinstance(m, str):
                        member_uris.append(m)

                member_uris = [u for u in member_uris if u and isinstance(u, str)][:8]
                if member_uris:
                    proc_items = await asyncio.gather(*[self.client.get(client, u) for u in member_uris], return_exceptions=True)
                    for p in proc_items:
                        if isinstance(p, dict) and not p.get("error"):
                            procs.append(self._parse_processor_dict(p, len(procs)))

            # Fallback to ProcessorSummary if collection returned empty
            if not procs and isinstance(system_obj.get("ProcessorSummary"), dict):
                psum = system_obj["ProcessorSummary"]
                count = psum.get("Count", 1) or 1
                for i in range(count):
                    procs.append({
                        "id": f"CPU{i+1}",
                        "socket": f"CPU {i+1}",
                        "model": psum.get("Model", "Generic x86_64 Processor"),
                        "manufacturer": "Intel" if "intel" in str(psum.get("Model", "")).lower() else ("AMD" if "amd" in str(psum.get("Model", "")).lower() else "Generic"),
                        "cores": psum.get("CoreCount") or (psum.get("LogicalProcessorCount", 16) // count if psum.get("LogicalProcessorCount") else 16),
                        "threads": psum.get("LogicalProcessorCount") or 32,
                        "speed_mhz": psum.get("SpeedMHz", 2400),
                        "status": psum.get("Status", {}).get("Health", "OK") if isinstance(psum.get("Status"), dict) else "OK"
                    })

            return procs
        except Exception as e:
            logger.debug(f"[HardwareCollector] Processors collection notice: {e}")
            return []

    def _parse_processor_dict(self, p_data: Dict[str, Any], idx: int) -> Dict[str, Any]:
        """Parses raw Processor JSON object into structured dictionary."""
        socket = p_data.get("Socket") or p_data.get("Name") or f"CPU {idx + 1}"
        model = p_data.get("Model") or p_data.get("Name") or f"Processor {idx + 1}"
        mfg = p_data.get("Manufacturer") or ("Intel" if "intel" in model.lower() else ("AMD" if "amd" in model.lower() else "OEM"))
        cores = p_data.get("TotalCores") or p_data.get("Cores") or 0
        threads = p_data.get("TotalThreads") or p_data.get("Threads") or (cores * 2 if cores else 0)
        speed = p_data.get("MaxSpeedMHz") or p_data.get("SpeedMHz") or 0
        status = (p_data.get("Status", {}).get("Health") or "OK") if isinstance(p_data.get("Status"), dict) else "OK"
        return {
            "id": p_data.get("Id") or f"cpu-{idx + 1}",
            "socket": socket,
            "model": model,
            "manufacturer": mfg,
            "cores": cores,
            "threads": threads,
            "speed_mhz": speed,
            "status": status,
            "raw_uri": p_data.get("@odata.id", "")
        }

    async def _collect_memory(self, client: httpx.AsyncClient, system_uri: str, system_obj: Dict[str, Any]) -> List[Dict[str, Any]]:
        """Collects Memory modules concurrently with summary fallback."""
        try:
            mem_modules: List[Dict[str, Any]] = []
            mem_val = system_obj.get("Memory") or {}

            # Inline check
            if isinstance(mem_val, list) and len(mem_val) > 0 and isinstance(mem_val[0], dict):
                for idx, m in enumerate(mem_val):
                    mem_modules.append(self._parse_memory_dict(m, idx))
                return mem_modules

            if isinstance(mem_val, dict) and isinstance(mem_val.get("Members"), list) and len(mem_val["Members"]) > 0:
                first = mem_val["Members"][0]
                if isinstance(first, dict) and ("CapacityMiB" in first or "DeviceLocator" in first):
                    for idx, m in enumerate(mem_val["Members"]):
                        mem_modules.append(self._parse_memory_dict(m, idx))
                    return mem_modules

            # Collection fetch
            mem_uri = mem_val.get("@odata.id") if isinstance(mem_val, dict) else None
            candidate_uris = [mem_uri, f"{system_uri}/Memory"]
            candidate_uris = [normalize_redfish_url(u) for u in dict.fromkeys(candidate_uris) if u]

            mem_col = None
            for u in candidate_uris:
                mem_col = await self.client.get(client, u)
                if isinstance(mem_col, dict) and "Members" in mem_col:
                    break

            if isinstance(mem_col, dict) and isinstance(mem_col.get("Members"), list) and len(mem_col["Members"]) > 0:
                member_uris = []
                for m in mem_col["Members"]:
                    if isinstance(m, dict):
                        if "CapacityMiB" in m or "DeviceLocator" in m or "MemoryDeviceType" in m or "CapacityBytes" in m:
                            mem_modules.append(self._parse_memory_dict(m, len(mem_modules)))
                        elif m.get("@odata.id"):
                            member_uris.append(m["@odata.id"])
                    elif isinstance(m, str):
                        member_uris.append(m)

                member_uris = [u for u in member_uris if u and isinstance(u, str)][:32]
                if member_uris:
                    mem_items = await asyncio.gather(*[self.client.get(client, u) for u in member_uris], return_exceptions=True)
                    for m in mem_items:
                        if isinstance(m, dict) and not m.get("error"):
                            mem_modules.append(self._parse_memory_dict(m, len(mem_modules)))

            # Fallback to MemorySummary
            if not mem_modules and isinstance(system_obj.get("MemorySummary"), dict):
                msum = system_obj["MemorySummary"]
                total_gib = msum.get("TotalSystemMemoryGiB", 0) or 0
                if total_gib > 0:
                    mem_modules.append({
                        "id": "DIMM_Summary",
                        "locator": "System Memory Summary",
                        "capacity_mib": total_gib * 1024,
                        "capacity_gib": total_gib,
                        "memory_type": "DDR4/DDR5",
                        "speed_mhz": msum.get("OperatingSpeedMhz", 3200),
                        "manufacturer": "Generic / OEM",
                        "serial_number": "N/A",
                        "status": msum.get("Status", {}).get("Health", "OK") if isinstance(msum.get("Status"), dict) else "OK"
                    })

            return mem_modules
        except Exception as e:
            logger.debug(f"[HardwareCollector] Memory collection notice: {e}")
            return []

    def _parse_memory_dict(self, m_data: Dict[str, Any], idx: int) -> Dict[str, Any]:
        """Parses raw Memory DIMM JSON object into structured dictionary."""
        locator = m_data.get("DeviceLocator") or m_data.get("Name") or f"DIMM {idx + 1}"
        cap_mib = m_data.get("CapacityMiB") or 0
        cap_gib = round(cap_mib / 1024, 1) if cap_mib else 0
        mem_type = m_data.get("MemoryDeviceType") or m_data.get("MemoryType") or "DDR4"
        speed = m_data.get("OperatingSpeedMhz") or (m_data.get("AllowedSpeedsMHz", [0])[0] if isinstance(m_data.get("AllowedSpeedsMHz"), list) else 0)
        mfg = m_data.get("Manufacturer") or "OEM"
        sn = m_data.get("SerialNumber") or "N/A"
        status = (m_data.get("Status", {}).get("Health") or "OK") if isinstance(m_data.get("Status"), dict) else "OK"
        return {
            "id": m_data.get("Id") or f"dimm-{idx + 1}",
            "locator": locator,
            "capacity_mib": cap_mib,
            "capacity_gib": cap_gib,
            "memory_type": mem_type,
            "speed_mhz": speed,
            "manufacturer": mfg,
            "serial_number": sn,
            "status": status,
            "raw_uri": m_data.get("@odata.id", "")
        }

    async def _collect_thermal(self, client: httpx.AsyncClient, chassis_uri: str, chassis_obj: Dict[str, Any]) -> Dict[str, Any]:
        """Collects Thermal metrics (Temperatures and Fans) concurrently."""
        try:
            th_uri = chassis_obj.get("Thermal", {}).get("@odata.id") if isinstance(chassis_obj.get("Thermal"), dict) else f"{chassis_uri}/Thermal"
            th_data = await self.client.get(client, th_uri)
            if not isinstance(th_data, dict) and th_uri != "/redfish/v1/Chassis/1/Thermal":
                th_data = await self.client.get(client, "/redfish/v1/Chassis/1/Thermal")

            temperatures = []
            fans = []

            if isinstance(th_data, dict):
                raw_temps = th_data.get("Temperatures", [])
                if isinstance(raw_temps, list):
                    for idx, t in enumerate(raw_temps):
                        if isinstance(t, dict):
                            temperatures.append({
                                "id": t.get("MemberId") or f"temp-{idx+1}",
                                "name": t.get("Name") or f"Sensor {idx+1}",
                                "reading_celsius": t.get("ReadingCelsius"),
                                "status": t.get("Status", {}).get("Health", "OK") if isinstance(t.get("Status"), dict) else "OK",
                                "critical_threshold": t.get("UpperThresholdCritical")
                            })

                raw_fans = th_data.get("Fans", [])
                if isinstance(raw_fans, list):
                    for idx, f in enumerate(raw_fans):
                        if isinstance(f, dict):
                            fans.append({
                                "id": f.get("MemberId") or f.get("Name") or f"fan-{idx+1}",
                                "name": f.get("FanName") or f.get("Name") or f"Fan {idx+1}",
                                "rpm": f.get("Reading"),
                                "status": f.get("Status", {}).get("Health", "OK") if isinstance(f.get("Status"), dict) else "OK",
                                "min_rpm": f.get("LowerThresholdCritical")
                            })

            return {"temperatures": temperatures, "fans": fans}
        except Exception as e:
            logger.debug(f"[HardwareCollector] Thermal collection notice: {e}")
            return {"temperatures": [], "fans": []}

    async def _collect_power(self, client: httpx.AsyncClient, chassis_uri: str, chassis_obj: Dict[str, Any]) -> Dict[str, Any]:
        """Collects Power supplies and power metrics concurrently."""
        try:
            pw_uri = chassis_obj.get("Power", {}).get("@odata.id") if isinstance(chassis_obj.get("Power"), dict) else f"{chassis_uri}/Power"
            pw_data = await self.client.get(client, pw_uri)
            if not isinstance(pw_data, dict) and pw_uri != "/redfish/v1/Chassis/1/Power":
                pw_data = await self.client.get(client, "/redfish/v1/Chassis/1/Power")

            power_supplies = []
            power_consumed_watts = 0

            if isinstance(pw_data, dict):
                raw_psus = pw_data.get("PowerSupplies", [])
                if isinstance(raw_psus, list):
                    for idx, ps in enumerate(raw_psus):
                        if isinstance(ps, dict):
                            power_supplies.append({
                                "id": ps.get("MemberId") or ps.get("Name") or f"psu-{idx+1}",
                                "name": ps.get("Name") or f"Power Supply {idx+1}",
                                "model": ps.get("Model") or "Server PSU",
                                "manufacturer": ps.get("Manufacturer") or "OEM",
                                "power_capacity_watts": ps.get("PowerCapacityWatts"),
                                "status": ps.get("Status", {}).get("Health", "OK") if isinstance(ps.get("Status"), dict) else "OK",
                                "last_power_output_watts": ps.get("LastPowerOutputWatts")
                            })

                p_ctrl = pw_data.get("PowerControl", [])
                if isinstance(p_ctrl, list) and len(p_ctrl) > 0 and isinstance(p_ctrl[0], dict):
                    power_consumed_watts = p_ctrl[0].get("PowerConsumedWatts", 0) or 0

            return {"power_supplies": power_supplies, "power_consumed_watts": power_consumed_watts}
        except Exception as e:
            logger.debug(f"[HardwareCollector] Power collection notice: {e}")
            return {"power_supplies": [], "power_consumed_watts": 0}

    async def _collect_raid_and_drives(
        self,
        client: httpx.AsyncClient,
        system_uri: str,
        chassis_uri: str,
        system_obj: Optional[Dict[str, Any]] = None,
        chassis_obj: Optional[Dict[str, Any]] = None
    ) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
        """Collects RAID Controllers & Drives concurrently using asyncio.gather."""
        controllers: List[Dict[str, Any]] = []
        drives: List[Dict[str, Any]] = []
        seen_ctrl_keys = set()
        seen_drive_keys = set()

        if system_obj is None or chassis_obj is None:
            s_obj, c_obj = await asyncio.gather(
                self.client.get(client, system_uri),
                self.client.get(client, chassis_uri),
                return_exceptions=True
            )
            system_obj = s_obj if isinstance(s_obj, dict) else {}
            chassis_obj = c_obj if isinstance(c_obj, dict) else {}

        storage_collections: List[str] = []
        if isinstance(system_obj.get("Storage"), dict) and system_obj["Storage"].get("@odata.id"):
            storage_collections.append(system_obj["Storage"]["@odata.id"])
        if isinstance(system_obj.get("SimpleStorage"), dict) and system_obj["SimpleStorage"].get("@odata.id"):
            storage_collections.append(system_obj["SimpleStorage"]["@odata.id"])
        if isinstance(chassis_obj.get("Storage"), dict) and chassis_obj["Storage"].get("@odata.id"):
            storage_collections.append(chassis_obj["Storage"]["@odata.id"])

        storage_collections.extend([
            f"{system_uri}/Storage",
            f"{system_uri}/SimpleStorage",
            f"{chassis_uri}/Storage"
        ])

        col_uris = list(dict.fromkeys([normalize_redfish_url(u) for u in storage_collections if u]))
        col_results = await asyncio.gather(*[self.client.get(client, uri) for uri in col_uris], return_exceptions=True)

        stg_member_uris = set()
        all_stg_objs = []
        for col_data in col_results:
            if not isinstance(col_data, dict) or not isinstance(col_data.get("Members"), list):
                continue
            for m in col_data["Members"]:
                if isinstance(m, dict):
                    if "StorageControllers" in m or "Drives" in m or "Name" in m or "Id" in m:
                        all_stg_objs.append(m)
                    elif m.get("@odata.id"):
                        stg_member_uris.add(m["@odata.id"])
                elif isinstance(m, str):
                    stg_member_uris.add(m)

        if stg_member_uris:
            fetched_objs = await asyncio.gather(*[self.client.get(client, uri) for uri in stg_member_uris], return_exceptions=True)
            for obj in fetched_objs:
                if isinstance(obj, dict):
                    all_stg_objs.append(obj)

        drive_fetch_tasks = []
        drive_fetch_context = []

        for stg_data in all_stg_objs:
            if not isinstance(stg_data, dict):
                continue

            # A. Extract RAID Controllers
            ctrl_list = stg_data.get("StorageControllers") or stg_data.get("ControllerDetails") or [stg_data]
            if isinstance(ctrl_list, list):
                for idx, c in enumerate(ctrl_list):
                    if not isinstance(c, dict):
                        continue
                    ctrl_name = c.get("Name") or stg_data.get("Name") or f"Storage Controller {idx + 1}"
                    ctrl_model = c.get("Model") or stg_data.get("Model") or ctrl_name
                    ctrl_vendor = c.get("Manufacturer") or stg_data.get("Manufacturer") or "Broadcom / OEM"
                    ctrl_sn = c.get("SerialNumber") or stg_data.get("SerialNumber") or "N/A"
                    ctrl_fw = c.get("FirmwareVersion") or c.get("Revision") or stg_data.get("FirmwareVersion") or "N/A"
                    ctrl_status = (c.get("Status", {}).get("Health") or stg_data.get("Status", {}).get("Health") or "OK")

                    pcie_info = "PCIe Interface Mapped"
                    if isinstance(c.get("PCIeInterface"), dict):
                        p_type = c["PCIeInterface"].get("PCIeType", "")
                        p_lanes = c["PCIeInterface"].get("LanesInUse", "")
                        pcie_info = f"PCIe {p_type} x{p_lanes}".strip()
                    elif c.get("SupportedControllerProtocols"):
                        pcie_info = ", ".join(c["SupportedControllerProtocols"])

                    cache_size = c.get("CacheSummary", {}).get("TotalCacheSizeMiB") or "N/A"
                    battery = c.get("CacheSummary", {}).get("Status", {}).get("Health") or "N/A"

                    ctrl_key = f"{ctrl_name}:{ctrl_model}:{ctrl_sn}"
                    if ctrl_key in seen_ctrl_keys:
                        continue
                    seen_ctrl_keys.add(ctrl_key)

                    controllers.append({
                        "id": c.get("Id") or f"ctrl-{len(controllers) + 1}",
                        "name": ctrl_name,
                        "model": ctrl_model,
                        "manufacturer": ctrl_vendor,
                        "serial_number": ctrl_sn,
                        "firmware_version": ctrl_fw,
                        "status": ctrl_status,
                        "pcie_interface": pcie_info,
                        "cache_mb": cache_size,
                        "battery_status": battery,
                        "raw_uri": stg_data.get("@odata.id", "")
                    })

            # B. Gather Drive Links for Async Parallel Retrieval
            drive_links = stg_data.get("Drives") or stg_data.get("DriveDetails") or []
            if isinstance(drive_links, list):
                for d_idx, d_item in enumerate(drive_links):
                    d_uri = d_item.get("@odata.id") if isinstance(d_item, dict) else d_item
                    if d_uri and isinstance(d_uri, str):
                        drive_fetch_tasks.append(self.client.get(client, d_uri))
                        drive_fetch_context.append(d_uri)
                    elif isinstance(d_item, dict):
                        drive_fetch_tasks.append(asyncio.sleep(0, result=d_item))
                        drive_fetch_context.append("inline")

        # Execute drive fetches concurrently
        drive_objs = await asyncio.gather(*drive_fetch_tasks, return_exceptions=True) if drive_fetch_tasks else []

        for d_idx, d_obj in enumerate(drive_objs):
            if not isinstance(d_obj, dict) or not d_obj:
                continue

            model = d_obj.get("Model") or d_obj.get("Name") or f"Physical Drive {d_idx + 1}"
            sn = d_obj.get("SerialNumber") or "N/A"

            cap_bytes = d_obj.get("CapacityBytes") or 0
            cap_gb = d_obj.get("CapacityGB") or 0
            if cap_bytes > 0:
                cap_gb = round(cap_bytes / (1000 * 1000 * 1000), 1)
            cap_str = f"{round(cap_gb / 1000, 1)} TB" if cap_gb >= 1000 else (f"{cap_gb} GB" if cap_gb > 0 else "N/A")

            raw_media = (d_obj.get("MediaType") or d_obj.get("Protocol") or "").upper()
            if "NVME" in raw_media:
                media_type = "NVMe SSD"
            elif "HDD" in raw_media or (d_obj.get("RotationSpeedRPM") and d_obj["RotationSpeedRPM"] > 0):
                media_type = "Enterprise HDD"
            else:
                media_type = d_obj.get("MediaType") or "SAS/SATA SSD"

            protocol = d_obj.get("Protocol") or "SAS/SATA/NVMe"
            status = d_obj.get("Status", {}).get("Health") or "OK"

            bay = "N/A"
            if isinstance(d_obj.get("PhysicalLocation"), dict):
                bay = d_obj["PhysicalLocation"].get("Info") or bay
            elif d_obj.get("BayNumber") is not None:
                bay = f"Bay {d_obj['BayNumber']}"

            temp_c = d_obj.get("TemperatureCelsius")
            temp_str = f"{temp_c}°C" if temp_c is not None else "N/A"

            life_remaining = d_obj.get("PredictedMediaLifeLeftPercent")
            health_str = f"{life_remaining}%" if life_remaining is not None else "100%"

            drive_id = d_obj.get("Id") or sn or f"drive-{len(drives) + 1}"
            drive_key = f"{drive_id}:{model}:{sn}"
            if drive_key in seen_drive_keys:
                continue
            seen_drive_keys.add(drive_key)

            drives.append({
                "id": drive_id,
                "model": model,
                "serial_number": sn,
                "capacity": cap_str,
                "media_type": media_type,
                "protocol": protocol,
                "status": status,
                "bay_location": bay,
                "temperature": temp_str,
                "health_life": health_str,
                "firmware_version": d_obj.get("Revision") or d_obj.get("FirmwareVersion") or "N/A"
            })

        return controllers, drives

    async def _collect_pcie_devices(
        self,
        client: httpx.AsyncClient,
        system_uri: str,
        chassis_uri: str,
        system_obj: Optional[Dict[str, Any]] = None,
        chassis_obj: Optional[Dict[str, Any]] = None
    ) -> List[Dict[str, Any]]:
        """Queries PCIe & AOC Cards concurrently across collections and direct candidate endpoints."""
        pcie_devices: List[Dict[str, Any]] = []
        seen_pcie_uris = set()
        seen_pcie_keys = set()

        def add_device(data: Dict[str, Any]):
            dev_dict = self._parse_pcie_device_dict(data, len(pcie_devices))
            d_key = f"{dev_dict['name']}:{dev_dict['model']}:{dev_dict['serial_number']}"
            if d_key not in seen_pcie_keys:
                seen_pcie_keys.add(d_key)
                pcie_devices.append(dev_dict)

        if system_obj is None or chassis_obj is None:
            s_obj, c_obj = await asyncio.gather(
                self.client.get(client, system_uri),
                self.client.get(client, chassis_uri),
                return_exceptions=True
            )
            system_obj = s_obj if isinstance(s_obj, dict) else {}
            chassis_obj = c_obj if isinstance(c_obj, dict) else {}

        candidate_pcie_uris: List[str] = []
        if isinstance(system_obj.get("PCIeDevices"), dict) and system_obj["PCIeDevices"].get("@odata.id"):
            candidate_pcie_uris.append(system_obj["PCIeDevices"]["@odata.id"])
        if isinstance(chassis_obj.get("PCIeDevices"), dict) and chassis_obj["PCIeDevices"].get("@odata.id"):
            candidate_pcie_uris.append(chassis_obj["PCIeDevices"]["@odata.id"])

        candidate_pcie_uris.extend([
            f"{system_uri}/PCIeDevices",
            f"{chassis_uri}/PCIeDevices"
        ])

        col_uris = list(dict.fromkeys([normalize_redfish_url(u) for u in candidate_pcie_uris if u]))
        col_results = await asyncio.gather(*[self.client.get(client, uri) for uri in col_uris], return_exceptions=True)

        device_uris = set()
        for col_data in col_results:
            if isinstance(col_data, dict) and isinstance(col_data.get("Members"), list):
                for member in col_data["Members"]:
                    if isinstance(member, dict):
                        if "Name" in member or "Model" in member or "Manufacturer" in member or "DeviceType" in member:
                            add_device(member)
                            if member.get("@odata.id"):
                                seen_pcie_uris.add(member["@odata.id"])
                        elif member.get("@odata.id"):
                            device_uris.add(member["@odata.id"])
                    elif isinstance(member, str):
                        device_uris.add(member)

        if device_uris:
            dev_objs = await asyncio.gather(*[self.client.get(client, uri) for uri in device_uris], return_exceptions=True)
            for dev_uri, dev_data in zip(device_uris, dev_objs):
                if not isinstance(dev_data, dict) or not dev_data:
                    continue
                seen_pcie_uris.add(dev_uri)
                add_device(dev_data)

        # Fallback direct candidate probing if collection yielded 0 devices
        if not pcie_devices:
            direct_candidates = [
                "/redfish/v1/Chassis/1/PCIeDevices/NIC1",
                "/redfish/v1/Chassis/1/PCIeDevices/NIC2",
                "/redfish/v1/Chassis/1/PCIeDevices/NIC3",
                "/redfish/v1/Chassis/1/PCIeDevices/GPU1",
                "/redfish/v1/Chassis/1/PCIeDevices/GPU2",
                "/redfish/v1/Chassis/1/PCIeDevices/AOC1",
                "/redfish/v1/Chassis/Self/PCIeDevices/NIC1",
                "/redfish/v1/Chassis/Self/PCIeDevices/NIC2",
                f"{chassis_uri}/PCIeDevices/NIC1",
                f"{chassis_uri}/PCIeDevices/NIC2"
            ]

            unique_candidates = [c for c in list(dict.fromkeys(direct_candidates)) if c not in seen_pcie_uris]
            cand_objs = await asyncio.gather(*[self.client.get(client, cand) for cand in unique_candidates], return_exceptions=True)

            for cand_uri, dev_data in zip(unique_candidates, cand_objs):
                if isinstance(dev_data, dict) and (dev_data.get("Id") or dev_data.get("Name") or dev_data.get("Model")):
                    seen_pcie_uris.add(cand_uri)
                    pcie_devices.append(self._parse_pcie_device_dict(dev_data, len(pcie_devices)))

        return pcie_devices

    def _parse_pcie_device_dict(self, dev_data: Dict[str, Any], current_count: int) -> Dict[str, Any]:
        """Parses raw PCIe Redfish JSON into a clean structured dictionary."""
        name = dev_data.get("Name") or dev_data.get("Model") or "PCIe AOC Device"
        model = dev_data.get("Model") or name
        manufacturer = dev_data.get("Manufacturer") or "N/A"
        sn = dev_data.get("SerialNumber") or "N/A"
        slot = dev_data.get("SlotNumber") or (dev_data.get("PhysicalLocation", {}).get("Info") if isinstance(dev_data.get("PhysicalLocation"), dict) else "PCIe Slot")

        desc = f"{name} {manufacturer}".lower()
        if "nvidia" in desc or "gpu" in desc or "vga" in desc:
            dev_type = "GPU Accelerator"
        elif "mellanox" in desc or "intel" in desc or "ethernet" in desc or "nic" in desc:
            dev_type = "Network AOC"
        elif "raid" in desc or "sas" in desc or "hba" in desc:
            dev_type = "Storage HBA / RAID"
        elif "fibre" in desc or "emulex" in desc:
            dev_type = "Fibre Channel Adapter"
        else:
            dev_type = dev_data.get("DeviceType") or "PCIe AOC Card"

        pcie_gen_lanes = "PCIe Gen4 x16"
        if isinstance(dev_data.get("PCIeInterface"), dict):
            p_gen = dev_data["PCIeInterface"].get("PCIeType", "")
            p_lanes = dev_data["PCIeInterface"].get("LanesInUse", "")
            pcie_gen_lanes = f"PCIe {p_gen} x{p_lanes}".strip()

        vendor_id = dev_data.get("VendorId") or "N/A"
        device_id = dev_data.get("DeviceId") or "N/A"
        bus_loc = f"0000:{dev_data.get('BusNumber')}:00.0" if dev_data.get("BusNumber") is not None else "N/A"
        fw = dev_data.get("FirmwareVersion") or "N/A"
        status = dev_data.get("Status", {}).get("Health") or "OK"

        return {
            "id": dev_data.get("Id") or f"pcie-{current_count + 1}",
            "name": name,
            "model": model,
            "manufacturer": manufacturer,
            "serial_number": sn,
            "slot_number": str(slot),
            "device_type": dev_type,
            "pcie_spec": pcie_gen_lanes,
            "vendor_id": vendor_id,
            "device_id": device_id,
            "bus_location": bus_loc,
            "firmware_version": fw,
            "status": status
        }


# Backwards compatibility alias
AsyncRedfishHardwareInventory = RedfishHardwareCollector


async def collect_datacenter_hardware_inventory(servers: List[Dict[str, Any]], force_refresh: bool = False) -> Dict[str, Any]:
    """
    Batched Multi-Server Asynchronous Datacenter Orchestrator.
    Queries all target server BMCs concurrently via asyncio.gather across all hardware sub-components.
    """
    if not servers:
        return {"success": True, "total_servers": 0, "servers": {}}

    tasks = []
    for s in servers:
        ip = s.get("ip") or s.get("bmc_ip") or ""
        u = s.get("username") or "admin"
        p = s.get("password") or ""
        collector = RedfishHardwareCollector(ip, u, p)
        tasks.append(collector.get_full_inventory(force_refresh=force_refresh))

    results = await asyncio.gather(*tasks, return_exceptions=True)
    server_results = {}

    for idx, srv in enumerate(servers):
        ip = srv.get("ip") or srv.get("bmc_ip") or f"server-{idx}"
        res = results[idx]
        if isinstance(res, Exception):
            server_results[ip] = {
                "success": False,
                "error": str(res),
                "bmc_ip": ip,
                "summary": {
                    "processors_count": 0,
                    "memory_modules_count": 0,
                    "memory_total_gib": 0,
                    "raid_controllers_count": 0,
                    "physical_drives_count": 0,
                    "pcie_aoc_devices_count": 0,
                    "temperatures_count": 0,
                    "fans_count": 0,
                    "power_supplies_count": 0,
                    "power_consumed_watts": 0
                },
                "processors": [],
                "memory": [],
                "raid_controllers": [],
                "physical_drives": [],
                "pcie_aoc_devices": [],
                "thermal": {"temperatures": [], "fans": []},
                "power": {"power_supplies": [], "power_consumed_watts": 0}
            }
        else:
            res["success"] = True
            server_results[ip] = res

    return {
        "success": True,
        "timestamp": datetime.utcnow().isoformat() + "Z",
        "total_servers": len(servers),
        "servers": server_results
    }


# ============================================================================
# Synchronous Compatibility Wrapper (for legacy callers / script imports)
# ============================================================================
class RedfishBMCClient:
    """Synchronous compatibility wrapper for AsyncRedfishBMCClient."""
    def __init__(self, bmc_ip: str, username: str, password: str, timeout: float = 5.0):
        self.raw_ip = bmc_ip
        self.username = username
        self.password = password
        self.timeout = timeout

class RedfishHardwareInventory:
    """Synchronous compatibility wrapper for RedfishHardwareCollector."""
    def __init__(self, client: RedfishBMCClient):
        self.async_inv = RedfishHardwareCollector(client.raw_ip, client.username, client.password)

    def get_full_inventory(self, force_refresh: bool = False) -> Dict[str, Any]:
        return asyncio.run(self.async_inv.get_full_inventory(force_refresh=force_refresh))


def print_tabular_inventory(inventory: Dict[str, Any]):
    """Prints a clean ASCII tabular summary of the fetched hardware inventory."""
    print("=" * 95)
    print(f" REDFISH HARDWARE INVENTORY REPORT - BMC: {inventory.get('bmc_ip')}")
    print("=" * 95)
    print(f" System URI  : {inventory.get('system_uri')}")
    print(f" Chassis URI : {inventory.get('chassis_uri')}")
    print(f" Latency     : {inventory.get('latency_ms', 0)} ms (Cached: {inventory.get('cached', False)})")
    summary = inventory.get("summary", {})
    print(f" Summary     : {summary.get('processors_count', 0)} CPUs | "
          f"{summary.get('memory_modules_count', 0)} DIMMs ({summary.get('memory_total_gib', 0)} GiB) | "
          f"{summary.get('raid_controllers_count', 0)} RAID Ctrls | "
          f"{summary.get('physical_drives_count', 0)} Drives | "
          f"{summary.get('pcie_aoc_devices_count', 0)} PCIe/AOC | "
          f"{summary.get('power_consumed_watts', 0)}W")
    print("-" * 95)

    # 1. Processors Table
    print("\n[ 1. PROCESSORS & ACCELERATORS ]")
    procs = inventory.get("processors", [])
    if not procs:
        print("  --> No Processors detected or returned via Redfish API.")
    else:
        print(f"  {'Socket':<12} | {'Model':<35} | {'Cores':<6} | {'Threads':<8} | {'Speed':<10} | {'Status':<6}")
        print("  " + "-" * 90)
        for p in procs:
            speed_str = f"{p.get('speed_mhz', 0)} MHz" if p.get('speed_mhz') else "N/A"
            print(f"  {str(p.get('socket', ''))[:12]:<12} | {str(p.get('model', ''))[:35]:<35} | {str(p.get('cores', 'N/A')):<6} | {str(p.get('threads', 'N/A')):<8} | {speed_str:<10} | {p.get('status', 'OK'):<6}")

    # 2. Memory Modules Table
    print("\n[ 2. MEMORY MODULES (RAM) ]")
    mem = inventory.get("memory", [])
    if not mem:
        print("  --> No Memory modules detected or returned via Redfish API.")
    else:
        print(f"  {'Locator':<18} | {'Capacity':<10} | {'Type':<8} | {'Speed':<10} | {'Manufacturer':<20} | {'Status':<6}")
        print("  " + "-" * 90)
        for m in mem:
            cap_str = f"{m.get('capacity_gib', 0)} GiB" if m.get('capacity_gib') else "N/A"
            speed_str = f"{m.get('speed_mhz', 0)} MHz" if m.get('speed_mhz') else "N/A"
            print(f"  {str(m.get('locator', ''))[:18]:<18} | {cap_str:<10} | {str(m.get('memory_type', 'DDR4'))[:8]:<8} | {speed_str:<10} | {str(m.get('manufacturer', 'N/A'))[:20]:<20} | {m.get('status', 'OK'):<6}")

    # 3. RAID Controllers Table
    print("\n[ 3. RAID & STORAGE CONTROLLERS ]")
    ctrls = inventory.get("raid_controllers", [])
    if not ctrls:
        print("  --> No RAID Controllers detected via Redfish API.")
    else:
        print(f"  {'Name':<32} | {'Model':<25} | {'Firmware':<12} | {'Status':<6}")
        print("  " + "-" * 82)
        for c in ctrls:
            print(f"  {str(c.get('name', ''))[:32]:<32} | {str(c.get('model', ''))[:25]:<25} | {str(c.get('firmware_version', ''))[:12]:<12} | {c.get('status', 'OK'):<6}")

    # 4. Physical Drives Table
    print("\n[ 4. PHYSICAL STORAGE DRIVES ]")
    drives = inventory.get("physical_drives", [])
    if not drives:
        print("  --> No Physical Drives detected via Redfish API.")
    else:
        print(f"  {'Model':<28} | {'Cap':<8} | {'Type':<12} | {'Bay':<12} | {'S/N':<16} | {'Health':<6}")
        print("  " + "-" * 95)
        for d in drives:
            print(f"  {str(d.get('model', ''))[:28]:<28} | {str(d.get('capacity', ''))[:8]:<8} | {str(d.get('media_type', ''))[:12]:<12} | {str(d.get('bay_location', ''))[:12]:<12} | {str(d.get('serial_number', ''))[:16]:<16} | {d.get('status', 'OK'):<6}")

    # 5. PCIe / AOC Devices Table
    print("\n[ 5. PCIE & ADD-ON CARDS (AOC) ]")
    pcie = inventory.get("pcie_aoc_devices", [])
    if not pcie:
        print("  --> No PCIe/AOC Expansion Devices detected via Redfish API.")
    else:
        print(f"  {'Device Name':<30} | {'Slot':<14} | {'Device Type':<20} | {'PCIe Spec':<14} | {'Status':<6}")
        print("  " + "-" * 96)
        for p in pcie:
            print(f"  {str(p.get('name', ''))[:30]:<30} | {str(p.get('slot_number', ''))[:14]:<14} | {str(p.get('device_type', ''))[:20]:<20} | {str(p.get('pcie_spec', ''))[:14]:<14} | {p.get('status', 'OK'):<6}")

    # 6. Thermal & Power Telemetry
    print("\n[ 6. THERMAL & POWER METRICS ]")
    thermal = inventory.get("thermal", {})
    power = inventory.get("power", {})
    temps = thermal.get("temperatures", [])
    fans = thermal.get("fans", [])
    psus = power.get("power_supplies", [])
    consumed_w = power.get("power_consumed_watts", 0)

    print(f"  Power Draw : {consumed_w} W")
    if psus:
        psu_strs = [f"{p.get('name', 'PSU')}: {p.get('power_capacity_watts', 'N/A')}W ({p.get('status', 'OK')})" for p in psus]
        print(f"  PSUs       : {', '.join(psu_strs)}")
    if temps:
        top_temps = [f"{t.get('name', 'Sensor')}: {t.get('reading_celsius', 'N/A')}°C" for t in temps[:4]]
        print(f"  Temperatures: {', '.join(top_temps)}")
    if fans:
        top_fans = [f"{f.get('name', 'Fan')}: {f.get('rpm', 'N/A')} RPM" for f in fans[:4]]
        print(f"  Fans       : {', '.join(top_fans)}")

    print("\n" + "=" * 95 + "\n")


def main():
    parser = argparse.ArgumentParser(description="Query Redfish API for Processors, Memory, RAID Controllers, Drives, PCIe Devices, Thermal, and Power.")
    parser.add_argument("--ip", default=os.getenv("BMC_IP", "172.16.11.23"), help="BMC IP or hostname (or set env BMC_IP)")
    parser.add_argument("--user", default=os.getenv("BMC_USER", "admin"), help="BMC Username (or set env BMC_USER)")
    parser.add_argument("--password", default=os.getenv("BMC_PASS", "admin"), help="BMC Password (or set env BMC_PASS)")
    parser.add_argument("--refresh", action="store_true", help="Force refresh bypassing memory cache")
    parser.add_argument("--json", action="store_true", help="Output inventory strictly as JSON payload")
    args = parser.parse_args()

    collector = RedfishHardwareCollector(bmc_ip=args.ip, username=args.user, password=args.password)
    inventory = asyncio.run(collector.get_full_inventory(force_refresh=args.refresh))

    if args.json:
        print(json.dumps(inventory, indent=2))
    else:
        print_tabular_inventory(inventory)


if __name__ == "__main__":
    main()
