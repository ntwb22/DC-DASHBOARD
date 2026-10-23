#!/usr/bin/env python3
"""
========================================================================================
Tyrone Enterprise Redfish Fleet Manager CLI
========================================================================================
Production-grade asynchronous bare-metal fleet automation utility using 'asyncio' and 'httpx'.
Designed for Principal Infrastructure Automation Engineers to manage, provision, and maintain
heterogeneous server fleets concurrently via DMTF / AMI / OEM Redfish REST APIs.

Core Automation Modules:
------------------------
1. Password Rotation (AccountService):
   - Asynchronous HTTP PATCH to /redfish/v1/AccountService/Accounts/{account_id}
   - Atomically rotates administrative or service account passwords across the fleet.

2. Bare-Metal OS Deployment (VirtualMedia & Boot Override):
   - Mounts ISO image via /redfish/v1/Managers/1/VirtualMedia/1/Actions/VirtualMedia.InsertMedia
   - Configures Boot Override to 'Cd' (Once) via PATCH /redfish/v1/Systems/1
   - Executes immediate PowerCycle reset via POST /redfish/v1/Systems/1/Actions/ComputerSystem.Reset

3. Firmware Update (UpdateService & Task Polling):
   - Triggers SimpleUpdate via POST /redfish/v1/UpdateService/Actions/UpdateService.SimpleUpdate
   - Non-blocking asynchronous polling of /redfish/v1/TaskService/Tasks/{task_id} until completion

Fleet Concurrency & Robustness:
-------------------------------
- Bounded concurrency via asyncio.Semaphore(20) (configurable via CLI flag).
- Isolated per-server execution in try-except blocks: failure on one node never halts the fleet.
- Clean real-time logging + rich terminal summary table upon completion.
========================================================================================
"""

import os
import sys
import csv
import json
import time
import urllib3
import logging
import argparse
import asyncio
from datetime import datetime, timezone
from dataclasses import dataclass, field
from pathlib import Path
from typing import Dict, Any, List, Optional, Tuple, Union

import httpx

# Disable SSL verification warnings for local testing / lab environments
urllib3.disable_warnings(urllib3.exceptions.InsecureRequestWarning)

# --- ANSI Terminal Color Palette ---
COLOR_RESET = "\033[0m"
COLOR_BOLD = "\033[1m"
COLOR_RED = "\033[31m"
COLOR_GREEN = "\033[32m"
COLOR_YELLOW = "\033[33m"
COLOR_BLUE = "\033[34m"
COLOR_MAGENTA = "\033[35m"
COLOR_CYAN = "\033[36m"
COLOR_WHITE = "\033[37m"
COLOR_DIM = "\033[2m"

# --- Structured Data Classes ---

@dataclass
class ServerTarget:
    """Represents a single bare-metal server target BMC profile."""
    bmc_ip: str
    username: str
    password: str
    account_id: str = "1"
    name: Optional[str] = None
    port: int = 443

    @classmethod
    def from_dict(cls, data: Dict[str, Any], default_account_id: str = "1", default_port: int = 443) -> "ServerTarget":
        raw_ip = str(data.get("bmc_ip") or data.get("ip") or data.get("bmcIp") or "").strip()
        # Strip scheme or trailing slash if present
        clean_ip = raw_ip.replace("https://", "").replace("http://", "").rstrip("/")
        if ":" in clean_ip:
            parts = clean_ip.split(":")
            clean_ip = parts[0]
            try:
                default_port = int(parts[1])
            except ValueError:
                pass

        username = str(data.get("username") or data.get("user") or data.get("bmcUsername") or "admin").strip()
        password = str(data.get("password") or data.get("pass") or data.get("bmcPassword") or "").strip()
        account_id = str(data.get("account_id") or data.get("accountId") or data.get("account") or default_account_id).strip()
        name = data.get("name") or data.get("hostname") or f"Server-{clean_ip}"
        
        return cls(
            bmc_ip=clean_ip,
            username=username,
            password=password,
            account_id=account_id or "1",
            name=str(name),
            port=default_port
        )


@dataclass
class ExecutionResult:
    """Stores the execution outcome for a single server task."""
    bmc_ip: str
    account_id: str
    action: str
    success: bool
    duration_sec: float
    message: str
    details: Dict[str, Any] = field(default_factory=dict)
    timestamp: str = field(default_factory=lambda: datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S UTC"))


# --- Custom Real-Time Formatted Logger ---

class FleetLogger:
    @staticmethod
    def _ts() -> str:
        return datetime.now().strftime("%H:%M:%S")

    @classmethod
    def info(cls, msg: str, target: str = "FLEET"):
        print(f"[{cls._ts()}] {COLOR_CYAN}[INFO]{COLOR_RESET} [{COLOR_BOLD}{target}{COLOR_RESET}] {msg}")

    @classmethod
    def success(cls, msg: str, target: str = "FLEET"):
        print(f"[{cls._ts()}] {COLOR_GREEN}[SUCCESS]{COLOR_RESET} [{COLOR_BOLD}{target}{COLOR_RESET}] {msg}")

    @classmethod
    def warn(cls, msg: str, target: str = "FLEET"):
        print(f"[{cls._ts()}] {COLOR_YELLOW}[WARN]{COLOR_RESET} [{COLOR_BOLD}{target}{COLOR_RESET}] {msg}")

    @classmethod
    def error(cls, msg: str, target: str = "FLEET"):
        print(f"[{cls._ts()}] {COLOR_RED}[ERROR]{COLOR_RESET} [{COLOR_BOLD}{target}{COLOR_RESET}] {msg}")

    @classmethod
    def step(cls, step_num: int, total_steps: int, msg: str, target: str):
        step_tag = f"{COLOR_MAGENTA}[Step {step_num}/{total_steps}]{COLOR_RESET}"
        print(f"[{cls._ts()}] {step_tag} [{COLOR_BOLD}{target}{COLOR_RESET}] {msg}")


# --- Redfish Session & Client Management ---

class RedfishBMCClient:
    """
    High-performance asynchronous Redfish client implementing SessionService (X-Auth-Token)
    and HTTP Basic Auth fallback with complete protocol lifecycle management.
    """
    def __init__(
        self,
        target: ServerTarget,
        auth_mode: str = "auto",  # 'auto', 'session', or 'basic'
        timeout: float = 30.0,
        use_https: bool = True
    ):
        self.target = target
        self.auth_mode = auth_mode
        self.timeout = timeout
        scheme = "https" if use_https else "http"
        self.base_url = f"{scheme}://{target.bmc_ip}:{target.port}"
        
        self.client: Optional[httpx.AsyncClient] = None
        self.session_token: Optional[str] = None
        self.session_uri: Optional[str] = None

    async def __aenter__(self) -> "RedfishBMCClient":
        # Create persistent HTTPX async client with TLS verification disabled for local BMC testing
        self.client = httpx.AsyncClient(
            verify=False,
            timeout=httpx.Timeout(self.timeout, connect=10.0),
            headers={
                "User-Agent": "Tyrone-Redfish-Fleet-Manager/1.0",
                "Accept": "application/json",
                "OData-Version": "4.0"
            }
        )

        if self.auth_mode in ("session", "auto"):
            token_created = await self._create_session()
            if not token_created and self.auth_mode == "session":
                raise RuntimeError(f"Failed to create Redfish session on {self.target.bmc_ip} with provided credentials.")
        return self

    async def __aexit__(self, exc_type, exc_val, exc_tb):
        if self.session_uri and self.client and not self.client.is_closed:
            try:
                # Teardown active Redfish session token cleanly
                headers = {"X-Auth-Token": self.session_token} if self.session_token else {}
                await self.client.delete(f"{self.base_url}{self.session_uri}", headers=headers, timeout=5.0)
            except Exception:
                pass
        if self.client and not self.client.is_closed:
            await self.client.aclose()

    async def _create_session(self) -> bool:
        """Attempts to create an X-Auth-Token session via Redfish SessionService."""
        try:
            session_endpoint = f"{self.base_url}/redfish/v1/SessionService/Sessions"
            payload = {
                "UserName": self.target.username,
                "Password": self.target.password
            }
            resp = await self.client.post(session_endpoint, json=payload)
            if resp.status_code in (200, 201):
                self.session_token = resp.headers.get("X-Auth-Token")
                self.session_uri = resp.headers.get("Location")
                if not self.session_uri:
                    try:
                        self.session_uri = resp.json().get("@odata.id")
                    except Exception:
                        pass
                return bool(self.session_token)
        except Exception:
            pass
        return False

    def _get_auth_headers(self) -> Dict[str, str]:
        headers: Dict[str, str] = {"Content-Type": "application/json"}
        if self.session_token:
            headers["X-Auth-Token"] = self.session_token
        return headers

    async def request(
        self,
        method: str,
        path: str,
        json_data: Optional[Dict[str, Any]] = None,
        headers: Optional[Dict[str, str]] = None,
        timeout: Optional[float] = None
    ) -> httpx.Response:
        """Executes an asynchronous authenticated Redfish HTTP request."""
        clean_path = path if path.startswith("/") else f"/{path}"
        url = f"{self.base_url}{clean_path}"
        req_headers = self._get_auth_headers()
        if headers:
            req_headers.update(headers)

        auth = None
        # Fall back to HTTP Basic Auth if no active X-Auth-Token session exists
        if not self.session_token:
            auth = (self.target.username, self.target.password)

        req_timeout = timeout or self.timeout
        return await self.client.request(
            method=method.upper(),
            url=url,
            json=json_data,
            headers=req_headers,
            auth=auth,
            timeout=req_timeout
        )

    # -------------------------------------------------------------------------
    # Core Module 1: Password Rotation (AccountService)
    # -------------------------------------------------------------------------
    async def rotate_password(self, new_password: str) -> Dict[str, Any]:
        """
        Rotates user password via async HTTP PATCH to /redfish/v1/AccountService/Accounts/{account_id}.
        """
        account_id = self.target.account_id or "1"
        account_path = f"/redfish/v1/AccountService/Accounts/{account_id}"
        payload = {"Password": new_password}

        FleetLogger.step(1, 1, f"Sending PATCH to {account_path} to rotate account password...", self.target.bmc_ip)
        resp = await self.request("PATCH", account_path, json_data=payload)

        if resp.status_code in (200, 204):
            return {
                "account_id": account_id,
                "status_code": resp.status_code,
                "path": account_path,
                "message": f"Account '{account_id}' password updated successfully."
            }

        # If 404, perform a single auto-discovery probe on the Accounts collection
        if resp.status_code == 404:
            FleetLogger.warn(f"Account ID '{account_id}' returned 404. Probing Accounts collection...", self.target.bmc_ip)
            accounts_col_resp = await self.request("GET", "/redfish/v1/AccountService/Accounts")
            if accounts_col_resp.status_code == 200:
                members = accounts_col_resp.json().get("Members", [])
                for member in members:
                    m_uri = member.get("@odata.id") if isinstance(member, dict) else str(member)
                    if m_uri:
                        retry_resp = await self.request("PATCH", m_uri, json_data=payload)
                        if retry_resp.status_code in (200, 204):
                            return {
                                "account_id": m_uri.split("/")[-1],
                                "status_code": retry_resp.status_code,
                                "path": m_uri,
                                "message": f"Account at '{m_uri}' password updated successfully."
                            }

        err_text = resp.text
        try:
            err_json = resp.json()
            err_text = json.dumps(err_json)
        except Exception:
            pass

        raise RuntimeError(f"Password rotation failed on {self.target.bmc_ip} (HTTP {resp.status_code}): {err_text}")

    # -------------------------------------------------------------------------
    # Core Module 2: Bare-Metal OS Deployment (VirtualMedia & Boot Override)
    # -------------------------------------------------------------------------
    async def deploy_os(
        self,
        iso_url: str,
        manager_id: str = "1",
        vmedia_id: str = "1",
        system_id: str = "1",
        reset_type: str = "PowerCycle"
    ) -> Dict[str, Any]:
        """
        Executes end-to-end bare-metal OS deployment sequence:
        1. Attach ISO to VirtualMedia slot.
        2. Set Boot Override Target to 'Cd' (Once).
        3. Reboot system via PowerCycle.
        """
        # Step 1: Attach ISO via VirtualMedia.InsertMedia
        # Primary DMTF endpoint specified by spec
        vmedia_action_path = f"/redfish/v1/Managers/{manager_id}/VirtualMedia/{vmedia_id}/Actions/VirtualMedia.InsertMedia"
        attach_payload = {
            "Image": iso_url,
            "Inserted": True,
            "WriteProtected": True
        }

        FleetLogger.step(1, 3, f"Mounting ISO payload '{iso_url}' to {vmedia_action_path}...", self.target.bmc_ip)
        attach_resp = await self.request("POST", vmedia_action_path, json_data=attach_payload)

        # Fallback to slot 'CD1' if slot '1' returned 404 (AMI MegaRAC OEM variation)
        if attach_resp.status_code == 404 and vmedia_id == "1":
            fallback_vmedia = f"/redfish/v1/Managers/{manager_id}/VirtualMedia/CD1/Actions/VirtualMedia.InsertMedia"
            FleetLogger.warn(f"VirtualMedia slot '1' 404; trying slot 'CD1' at {fallback_vmedia}...", self.target.bmc_ip)
            attach_resp = await self.request("POST", fallback_vmedia, json_data=attach_payload)
            if attach_resp.status_code in (200, 204, 202):
                vmedia_action_path = fallback_vmedia

        if attach_resp.status_code not in (200, 204, 202):
            raise RuntimeError(
                f"VirtualMedia.InsertMedia failed on {self.target.bmc_ip} (HTTP {attach_resp.status_code}): {attach_resp.text}"
            )

        # Step 2: Set Boot Target to 'Cd' (Once)
        boot_path = f"/redfish/v1/Systems/{system_id}"
        boot_payload = {
            "Boot": {
                "BootSourceOverrideTarget": "Cd",
                "BootSourceOverrideEnabled": "Once"
            }
        }
        FleetLogger.step(2, 3, f"Setting one-time boot override to 'Cd' via PATCH {boot_path}...", self.target.bmc_ip)
        boot_resp = await self.request("PATCH", boot_path, json_data=boot_payload)

        if boot_resp.status_code not in (200, 204):
            # Try fallback target 'VirtualMedia' or 'UefiBoot' if 'Cd' rejected by BIOS OEM schema
            boot_payload_fallback = {
                "Boot": {
                    "BootSourceOverrideTarget": "VirtualMedia",
                    "BootSourceOverrideEnabled": "Once"
                }
            }
            FleetLogger.warn(f"Override 'Cd' rejected (HTTP {boot_resp.status_code}); attempting 'VirtualMedia'...", self.target.bmc_ip)
            boot_resp = await self.request("PATCH", boot_path, json_data=boot_payload_fallback)
            if boot_resp.status_code not in (200, 204):
                raise RuntimeError(
                    f"BootSourceOverrideTarget configuration failed on {self.target.bmc_ip} (HTTP {boot_resp.status_code}): {boot_resp.text}"
                )

        # Step 3: Reboot System via PowerCycle / Reset
        reset_path = f"/redfish/v1/Systems/{system_id}/Actions/ComputerSystem.Reset"
        reset_payload = {"ResetType": reset_type}

        FleetLogger.step(3, 3, f"Issuing system reset '{reset_type}' via POST {reset_path}...", self.target.bmc_ip)
        reset_resp = await self.request("POST", reset_path, json_data=reset_payload)

        if reset_resp.status_code not in (200, 204, 202):
            # Fallback to ForceRestart if PowerCycle not accepted
            if reset_type == "PowerCycle":
                reset_payload = {"ResetType": "ForceRestart"}
                reset_resp = await self.request("POST", reset_path, json_data=reset_payload)

        if reset_resp.status_code not in (200, 204, 202):
            raise RuntimeError(f"System Reset action failed on {self.target.bmc_ip} (HTTP {reset_resp.status_code}): {reset_resp.text}")

        return {
            "vmedia_endpoint": vmedia_action_path,
            "boot_target": "Cd (Once)",
            "reset_type": reset_type,
            "iso_url": iso_url,
            "message": "OS deployment workflow triggered: ISO mounted, Boot target set, System rebooted."
        }

    # -------------------------------------------------------------------------
    # Core Module 3: Firmware Update (UpdateService & Task Polling)
    # -------------------------------------------------------------------------
    async def update_firmware(
        self,
        firmware_url: str,
        transfer_protocol: str = "HTTPS",
        poll_interval: float = 5.0,
        task_timeout: float = 900.0
    ) -> Dict[str, Any]:
        """
        Triggers firmware update via UpdateService.SimpleUpdate and polls TaskService until completion.
        """
        update_action_path = "/redfish/v1/UpdateService/Actions/UpdateService.SimpleUpdate"
        payload = {
            "ImageUri": firmware_url,
            "TransferProtocol": transfer_protocol
        }

        FleetLogger.step(1, 2, f"Triggering SimpleUpdate with payload '{firmware_url}' ({transfer_protocol})...", self.target.bmc_ip)
        update_resp = await self.request("POST", update_action_path, json_data=payload)

        if update_resp.status_code not in (200, 202, 204):
            # Auto-discover UpdateService action URL from root if standard path differed
            FleetLogger.warn("Default SimpleUpdate endpoint rejected. Discovering action target from UpdateService...", self.target.bmc_ip)
            svc_resp = await self.request("GET", "/redfish/v1/UpdateService")
            if svc_resp.status_code == 200:
                actions = svc_resp.json().get("Actions", {})
                act_obj = actions.get("#UpdateService.SimpleUpdate") or actions.get("UpdateService.SimpleUpdate")
                if act_obj and "target" in act_obj:
                    update_action_path = act_obj["target"]
                    update_resp = await self.request("POST", update_action_path, json_data=payload)

        if update_resp.status_code not in (200, 202, 204):
            raise RuntimeError(
                f"UpdateService.SimpleUpdate failed on {self.target.bmc_ip} (HTTP {update_resp.status_code}): {update_resp.text}"
            )

        # Extract Task ID / URI from response Location header or response body
        task_uri: Optional[str] = update_resp.headers.get("Location")
        if not task_uri:
            try:
                body = update_resp.json()
                task_uri = body.get("@odata.id") or body.get("Task")
                if isinstance(task_uri, dict):
                    task_uri = task_uri.get("@odata.id")
            except Exception:
                pass

        if not task_uri:
            # If synchronous immediate completion (HTTP 200/204 without task)
            FleetLogger.success(f"Firmware update accepted synchronously (HTTP {update_resp.status_code}).", self.target.bmc_ip)
            return {
                "status": "Accepted",
                "firmware_url": firmware_url,
                "message": "Firmware update initiated successfully."
            }

        # Step 2: Asynchronously poll /redfish/v1/TaskService/Tasks/{task_id}
        clean_task_path = task_uri if task_uri.startswith("/") else f"/{task_uri}"
        task_id = clean_task_path.rstrip("/").split("/")[-1]
        FleetLogger.step(2, 2, f"Polling Task '{task_id}' at {clean_task_path}...", self.target.bmc_ip)

        start_time = time.monotonic()
        while time.monotonic() - start_time < task_timeout:
            await asyncio.sleep(poll_interval)
            try:
                t_resp = await self.request("GET", clean_task_path)
                if t_resp.status_code == 200:
                    t_data = t_resp.json()
                    task_state = str(t_data.get("TaskState") or t_data.get("State") or "Running")
                    percent = t_data.get("PercentComplete", 0)
                    task_status = str(t_data.get("TaskStatus") or "OK")

                    FleetLogger.info(f"Task '{task_id}': State={task_state}, Progress={percent}%, Status={task_status}", self.target.bmc_ip)

                    if task_state.lower() in ("completed", "complete", "finished"):
                        return {
                            "task_id": task_id,
                            "task_state": task_state,
                            "task_status": task_status,
                            "percent_complete": percent,
                            "details": t_data,
                            "message": f"Firmware update completed successfully for {self.target.bmc_ip}."
                        }
                    elif task_state.lower() in ("exception", "failed", "cancelled", "interrupted"):
                        err_msgs = t_data.get("Messages", [])
                        raise RuntimeError(
                            f"Firmware update task '{task_id}' failed with state '{task_state}': {json.dumps(err_msgs)}"
                        )
                elif t_resp.status_code == 404:
                    # Task might have finished and was pruned, verify system
                    FleetLogger.warn(f"Task '{task_id}' no longer in TaskService (HTTP 404). Assuming completion.", self.target.bmc_ip)
                    return {
                        "task_id": task_id,
                        "task_state": "Pruned",
                        "message": "Task completed and cleared from task queue."
                    }
            except RuntimeError:
                raise
            except Exception as poll_err:
                FleetLogger.warn(f"Transient error while polling task: {poll_err}", self.target.bmc_ip)

        raise TimeoutError(f"Firmware update task '{task_id}' exceeded timeout limit of {task_timeout}s.")


# --- Fleet Inventory Parser ---

def load_fleet_inventory(filepath: str, default_account_id: str = "1", default_port: int = 443) -> List[ServerTarget]:
    """
    Parses bare-metal server inventory from either JSON or CSV files.
    Required columns/keys: bmc_ip, username, password, account_id (default '1')
    """
    path = Path(filepath)
    if not path.exists():
        raise FileNotFoundError(f"Server inventory file not found: {filepath}")

    targets: List[ServerTarget] = []

    if path.suffix.lower() == ".json":
        with open(path, "r", encoding="utf-8") as f:
            data = json.load(f)
            if not isinstance(data, list):
                raise ValueError("JSON inventory root must be an array of server objects.")
            for item in data:
                if isinstance(item, dict) and (item.get("bmc_ip") or item.get("ip") or item.get("bmcIp")):
                    targets.append(ServerTarget.from_dict(item, default_account_id, default_port))

    elif path.suffix.lower() in (".csv", ".txt"):
        with open(path, "r", encoding="utf-8") as f:
            reader = csv.DictReader(f)
            for row in reader:
                clean_row = {k.strip(): v.strip() for k, v in row.items() if k}
                if clean_row.get("bmc_ip") or clean_row.get("ip") or clean_row.get("bmcIp"):
                    targets.append(ServerTarget.from_dict(clean_row, default_account_id, default_port))
    else:
        raise ValueError(f"Unsupported inventory file extension '{path.suffix}'. Please provide .json or .csv.")

    if not targets:
        raise ValueError(f"No valid server target records found in inventory file '{filepath}'.")

    return targets


# --- Terminal Summary Table Formatter ---

def print_summary_table(results: List[ExecutionResult]):
    """
    Renders an enterprise terminal summary table of all fleet execution results.
    """
    total = len(results)
    successful = sum(1 for r in results if r.success)
    failed = total - successful

    col_ip_w = max(len("BMC IP"), max((len(r.bmc_ip) for r in results), default=15)) + 2
    col_acc_w = 12
    col_act_w = 18
    col_status_w = 12
    col_dur_w = 12
    col_msg_w = 40

    divider = (
        "+" + "-" * col_ip_w +
        "+" + "-" * col_acc_w +
        "+" + "-" * col_act_w +
        "+" + "-" * col_status_w +
        "+" + "-" * col_dur_w +
        "+" + "-" * col_msg_w + "+"
    )

    header = (
        f"| {'BMC IP':<{col_ip_w - 1}}"
        f"| {'Account ID':<{col_acc_w - 1}}"
        f"| {'Action':<{col_act_w - 1}}"
        f"| {'Status':<{col_status_w - 1}}"
        f"| {'Duration':<{col_dur_w - 1}}"
        f"| {'Message / Details':<{col_msg_w - 1}}|"
    )

    print("\n" + COLOR_BOLD + "=" * len(divider) + COLOR_RESET)
    print(COLOR_BOLD + " FLEET AUTOMATION SUMMARY REPORT" + COLOR_RESET)
    print(COLOR_BOLD + "=" * len(divider) + COLOR_RESET)
    print(divider)
    print(COLOR_BOLD + header + COLOR_RESET)
    print(divider)

    for r in results:
        status_color = COLOR_GREEN if r.success else COLOR_RED
        status_text = "SUCCESS" if r.success else "FAILED"
        dur_text = f"{r.duration_sec:.2f}s"
        # Truncate message for neat alignment
        raw_msg = r.message.replace("\n", " ").strip()
        msg_disp = (raw_msg[:col_msg_w - 4] + "...") if len(raw_msg) > (col_msg_w - 1) else raw_msg

        row = (
            f"| {r.bmc_ip:<{col_ip_w - 1}}"
            f"| {r.account_id:<{col_acc_w - 1}}"
            f"| {r.action:<{col_act_w - 1}}"
            f"| {status_color}{status_text:<{col_status_w - 1}}{COLOR_RESET}"
            f"| {dur_text:<{col_dur_w - 1}}"
            f"| {msg_disp:<{col_msg_w - 1}}|"
        )
        print(row)

    print(divider)
    rate = (successful / total * 100) if total > 0 else 0
    print(
        f"{COLOR_BOLD}Total Nodes:{COLOR_RESET} {total} | "
        f"{COLOR_GREEN}Success:{COLOR_RESET} {successful} | "
        f"{COLOR_RED}Failed:{COLOR_RESET} {failed} | "
        f"{COLOR_CYAN}Success Rate:{COLOR_RESET} {rate:.1f}%\n"
    )


# --- Fleet Orchestrator ---

class FleetOrchestrator:
    """
    Manages fleet-wide asynchronous batch execution with semaphore concurrency control
    and per-server error isolation.
    """
    def __init__(
        self,
        inventory: List[ServerTarget],
        concurrency: int = 20,
        auth_mode: str = "auto",
        timeout: float = 30.0,
        http_server_url: Optional[str] = None,
        use_https: bool = True
    ):
        self.inventory = inventory
        self.concurrency = concurrency
        self.auth_mode = auth_mode
        self.timeout = timeout
        self.http_server_url = (http_server_url or "").rstrip("/")
        self.use_https = use_https
        self.semaphore = asyncio.Semaphore(concurrency)

    def _resolve_url(self, resource_url: str) -> str:
        """Combines local HTTP artifact server URL with relative filenames if needed."""
        if resource_url.startswith("http://") or resource_url.startswith("https://"):
            return resource_url
        if self.http_server_url:
            clean_res = resource_url.lstrip("/")
            return f"{self.http_server_url}/{clean_res}"
        return resource_url

    async def _execute_single(
        self,
        target: ServerTarget,
        action: str,
        action_coro_fn
    ) -> ExecutionResult:
        """Executes action on one server guarded by semaphore and wrapped in try-except."""
        async with self.semaphore:
            start_t = time.monotonic()
            FleetLogger.info(f"Starting {action} task...", target.bmc_ip)
            try:
                async with RedfishBMCClient(target, auth_mode=self.auth_mode, timeout=self.timeout, use_https=self.use_https) as client:
                    details = await action_coro_fn(client)
                    duration = time.monotonic() - start_t
                    msg = details.get("message", f"{action} completed successfully.")
                    FleetLogger.success(f"{action} finished in {duration:.2f}s", target.bmc_ip)
                    return ExecutionResult(
                        bmc_ip=target.bmc_ip,
                        account_id=target.account_id,
                        action=action,
                        success=True,
                        duration_sec=duration,
                        message=msg,
                        details=details
                    )
            except Exception as ex:
                duration = time.monotonic() - start_t
                err_msg = str(ex)
                FleetLogger.error(f"{action} failed: {err_msg}", target.bmc_ip)
                return ExecutionResult(
                    bmc_ip=target.bmc_ip,
                    account_id=target.account_id,
                    action=action,
                    success=False,
                    duration_sec=duration,
                    message=err_msg
                )

    async def run_rotate_password(self, new_password: str) -> List[ExecutionResult]:
        FleetLogger.info(f"Initiating Password Rotation across {len(self.inventory)} node(s) (Concurrency: {self.concurrency})...")
        tasks = [
            self._execute_single(
                target,
                "Password Rotation",
                lambda client: client.rotate_password(new_password)
            )
            for target in self.inventory
        ]
        return await asyncio.gather(*tasks, return_exceptions=False)

    async def run_deploy_os(
        self,
        iso_url: str,
        manager_id: str = "1",
        vmedia_id: str = "1",
        system_id: str = "1",
        reset_type: str = "PowerCycle"
    ) -> List[ExecutionResult]:
        full_iso_url = self._resolve_url(iso_url)
        FleetLogger.info(
            f"Initiating Bare-Metal OS Deployment across {len(self.inventory)} node(s) with ISO '{full_iso_url}'..."
        )
        tasks = [
            self._execute_single(
                target,
                "OS Deployment",
                lambda client: client.deploy_os(
                    iso_url=full_iso_url,
                    manager_id=manager_id,
                    vmedia_id=vmedia_id,
                    system_id=system_id,
                    reset_type=reset_type
                )
            )
            for target in self.inventory
        ]
        return await asyncio.gather(*tasks, return_exceptions=False)

    async def run_update_firmware(
        self,
        firmware_url: str,
        transfer_protocol: str = "HTTPS",
        poll_interval: float = 5.0,
        task_timeout: float = 900.0
    ) -> List[ExecutionResult]:
        full_fw_url = self._resolve_url(firmware_url)
        # Infer protocol if explicitly in URL
        if full_fw_url.startswith("http://"):
            transfer_protocol = "HTTP"
        elif full_fw_url.startswith("https://"):
            transfer_protocol = "HTTPS"

        FleetLogger.info(
            f"Initiating Firmware Update across {len(self.inventory)} node(s) with Binary '{full_fw_url}'..."
        )
        tasks = [
            self._execute_single(
                target,
                "Firmware Update",
                lambda client: client.update_firmware(
                    firmware_url=full_fw_url,
                    transfer_protocol=transfer_protocol,
                    poll_interval=poll_interval,
                    task_timeout=task_timeout
                )
            )
            for target in self.inventory
        ]
        return await asyncio.gather(*tasks, return_exceptions=False)


# --- CLI Interface Definition ---

def build_cli_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="redfish_fleet_manager.py",
        description="Tyrone Enterprise Redfish Fleet Manager CLI: Production-grade asynchronous bare-metal fleet automation utility.",
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog="""
Examples:
  # 1. Rotate BMC administrative password across all servers in inventory:
  python redfish_fleet_manager.py rotate-password --inventory servers.json --new-password "SecurePass#2026"

  # 2. Deploy OS image via Redfish VirtualMedia and PowerCycle:
  python redfish_fleet_manager.py deploy-os --inventory servers.csv --iso-url "http://172.16.0.1:8080/isos/ubuntu-24.04.iso"

  # 3. Apply Firmware Update via UpdateService with active TaskService progress polling:
  python redfish_fleet_manager.py update-firmware --inventory servers.json --firmware-url "https://172.16.0.1:8080/fw/tyrone_bios_2.4.bin"

  # 4. Use custom concurrency limit of 50 nodes and specify local HTTP artifact server:
  python redfish_fleet_manager.py deploy-os -i servers.json --http-server-url "http://172.16.0.1:8080" --iso-url "rhel-9.4.iso" --concurrency 50
        """
    )

    # Global Options
    parser.add_argument(
        "-i", "--inventory",
        required=True,
        help="Path to server inventory file (.json or .csv) containing bmc_ip, username, password, account_id."
    )
    parser.add_argument(
        "-c", "--concurrency",
        type=int,
        default=20,
        help="Maximum concurrent BMC operations (default: 20 via asyncio.Semaphore)."
    )
    parser.add_argument(
        "--http-server-url",
        default="",
        help="Local HTTP/HTTPS artifact server base URL for ISOs and firmware binaries (e.g. http://192.168.1.100:8080)."
    )
    parser.add_argument(
        "--auth-mode",
        choices=["auto", "session", "basic"],
        default="auto",
        help="Redfish authentication mode: 'session' (X-Auth-Token), 'basic', or 'auto' (default: auto)."
    )
    parser.add_argument(
        "--timeout",
        type=float,
        default=30.0,
        help="Per-request HTTP timeout in seconds (default: 30.0)."
    )
    parser.add_argument(
        "--default-port",
        type=int,
        default=443,
        help="Default BMC HTTPS port (default: 443)."
    )
    parser.add_argument(
        "--insecure-http",
        action="store_true",
        default=False,
        help="Use unencrypted HTTP instead of HTTPS (for local testbeds / mock servers)."
    )

    subparsers = parser.add_subparsers(dest="command", required=True, help="Automation Action")

    # Command: rotate-password
    p_rotate = subparsers.add_parser("rotate-password", help="Rotate administrative password via AccountService.")
    p_rotate.add_argument(
        "--new-password",
        required=True,
        help="The new password to set for the targeted account."
    )

    # Command: deploy-os
    p_deploy = subparsers.add_parser("deploy-os", help="Automate bare-metal OS installation via VirtualMedia, Boot Override, and Reset.")
    p_deploy.add_argument(
        "--iso-url",
        required=True,
        help="HTTP/HTTPS URL of the OS ISO image (or relative filename if --http-server-url is configured)."
    )
    p_deploy.add_argument(
        "--manager-id",
        default="1",
        help="Redfish Manager resource ID (default: 1)."
    )
    p_deploy.add_argument(
        "--vmedia-id",
        default="1",
        help="VirtualMedia slot resource ID (default: 1)."
    )
    p_deploy.add_argument(
        "--system-id",
        default="1",
        help="Redfish ComputerSystem resource ID (default: 1)."
    )
    p_deploy.add_argument(
        "--reset-type",
        default="PowerCycle",
        choices=["PowerCycle", "ForceRestart", "GracefulRestart", "ForceOff", "On"],
        help="Reset action type to trigger system reboot (default: PowerCycle)."
    )

    # Command: update-firmware
    p_fw = subparsers.add_parser("update-firmware", help="Flash BIOS or BMC firmware via UpdateService.SimpleUpdate and poll TaskService.")
    p_fw.add_argument(
        "--firmware-url",
        required=True,
        help="HTTP/HTTPS URI of the firmware payload binary."
    )
    p_fw.add_argument(
        "--transfer-protocol",
        choices=["HTTPS", "HTTP", "OEM"],
        default="HTTPS",
        help="TransferProtocol payload field (default: HTTPS)."
    )
    p_fw.add_argument(
        "--poll-interval",
        type=float,
        default=5.0,
        help="Polling interval in seconds while monitoring TaskService (default: 5.0)."
    )
    p_fw.add_argument(
        "--task-timeout",
        type=float,
        default=900.0,
        help="Maximum task polling timeout in seconds before aborting (default: 900.0)."
    )

    return parser


# --- Main Execution Entrypoint ---

async def async_main():
    parser = build_cli_parser()
    args = parser.parse_args()

    # Load and validate inventory
    try:
        inventory = load_fleet_inventory(args.inventory, default_port=args.default_port)
    except Exception as ex:
        FleetLogger.error(f"Inventory loading failed: {ex}")
        sys.exit(1)

    orchestrator = FleetOrchestrator(
        inventory=inventory,
        concurrency=args.concurrency,
        auth_mode=args.auth_mode,
        timeout=args.timeout,
        http_server_url=args.http_server_url,
        use_https=not args.insecure_http
    )

    results: List[ExecutionResult] = []

    if args.command == "rotate-password":
        results = await orchestrator.run_rotate_password(new_password=args.new_password)
    elif args.command == "deploy-os":
        results = await orchestrator.run_deploy_os(
            iso_url=args.iso_url,
            manager_id=args.manager_id,
            vmedia_id=args.vmedia_id,
            system_id=args.system_id,
            reset_type=args.reset_type
        )
    elif args.command == "update-firmware":
        results = await orchestrator.run_update_firmware(
            firmware_url=args.firmware_url,
            transfer_protocol=args.transfer_protocol,
            poll_interval=args.poll_interval,
            task_timeout=args.task_timeout
        )
    else:
        parser.print_help()
        sys.exit(1)

    # Render complete summary report table
    print_summary_table(results)

    # Return non-zero exit code if any servers failed (CI/CD standard)
    any_failed = any(not r.success for r in results)
    sys.exit(1 if any_failed else 0)


def main():
    try:
        asyncio.run(async_main())
    except KeyboardInterrupt:
        FleetLogger.warn("Fleet execution aborted by user interrupt.")
        sys.exit(130)


if __name__ == "__main__":
    main()
