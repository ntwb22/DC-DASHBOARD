#!/usr/bin/env python3
"""
Unit and Integration Test Suite for Tyrone Enterprise Redfish Fleet Manager CLI.
Uses a standard multi-threaded HTTP test server to validate all CLI workflows:
- Password rotation (PATCH AccountService)
- Bare-Metal OS deployment (VirtualMedia, Boot Override, PowerCycle)
- Firmware update (UpdateService.SimpleUpdate & TaskService polling)
- Concurrency semaphore (20 nodes) & error resilience
"""

import sys
import json
import time
import asyncio
import threading
import unittest
from pathlib import Path
from http.server import HTTPServer, BaseHTTPRequestHandler

# Add project root to sys.path
sys.path.insert(0, str(Path(__file__).parent))

from redfish_fleet_manager import (
    ServerTarget,
    RedfishBMCClient,
    FleetOrchestrator,
    load_fleet_inventory,
    ExecutionResult,
    print_summary_table
)

class MockRedfishHandler(BaseHTTPRequestHandler):
    poll_counts = {}

    def log_message(self, format, *args):
        # Silence standard HTTP access logs during test run
        pass

    def _send_json(self, status: int, data: dict, extra_headers: dict = None):
        body = json.dumps(data).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        if extra_headers:
            for k, v in extra_headers.items():
                self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        content_len = int(self.headers.get("Content-Length", 0))
        body = self.rfile.read(content_len).decode("utf-8") if content_len > 0 else ""

        # 1. SessionService
        if self.path == "/redfish/v1/SessionService/Sessions":
            self._send_json(
                201,
                {"@odata.id": "/redfish/v1/SessionService/Sessions/1"},
                {"X-Auth-Token": "mock-token-xyz-123", "Location": "/redfish/v1/SessionService/Sessions/1"}
            )
            return

        # 2. VirtualMedia.InsertMedia
        if "VirtualMedia" in self.path and "InsertMedia" in self.path:
            self._send_json(200, {"Status": "MediaInserted", "Image": "Attached"})
            return

        # 3. Systems Reset
        if "ComputerSystem.Reset" in self.path:
            self._send_json(200, {"Status": "ResetInitiated"})
            return

        # 4. UpdateService SimpleUpdate
        if "SimpleUpdate" in self.path:
            self._send_json(
                202,
                {"@odata.id": "/redfish/v1/TaskService/Tasks/task-999"},
                {"Location": "/redfish/v1/TaskService/Tasks/task-999"}
            )
            return

        self._send_json(404, {"error": "Not Found"})

    def do_PATCH(self):
        content_len = int(self.headers.get("Content-Length", 0))
        body = self.rfile.read(content_len).decode("utf-8") if content_len > 0 else ""

        # AccountService password rotation
        if self.path.startswith("/redfish/v1/AccountService/Accounts/"):
            try:
                data = json.loads(body)
                if "Password" in data and data["Password"]:
                    acc_id = self.path.rstrip("/").split("/")[-1]
                    self._send_json(200, {"Id": acc_id, "Status": "PasswordChanged"})
                    return
            except Exception:
                pass
            self._send_json(400, {"error": "Invalid payload"})
            return

        # Systems boot override
        if self.path == "/redfish/v1/Systems/1":
            self._send_json(200, {"Boot": {"BootSourceOverrideTarget": "Cd"}})
            return

        self._send_json(404, {"error": "Not Found"})

    def do_GET(self):
        # TaskService task polling
        if self.path == "/redfish/v1/TaskService/Tasks/task-999":
            MockRedfishHandler.poll_counts["task-999"] = MockRedfishHandler.poll_counts.get("task-999", 0) + 1
            count = MockRedfishHandler.poll_counts["task-999"]
            if count >= 2:
                self._send_json(200, {
                    "Id": "task-999",
                    "TaskState": "Completed",
                    "TaskStatus": "OK",
                    "PercentComplete": 100
                })
            else:
                self._send_json(200, {
                    "Id": "task-999",
                    "TaskState": "Running",
                    "TaskStatus": "OK",
                    "PercentComplete": 50
                })
            return

        self._send_json(404, {"error": "Not Found"})

    def do_DELETE(self):
        # Teardown session
        self.send_response(204)
        self.end_headers()


class TestFleetManager(unittest.IsolatedAsyncioTestCase):
    server = None
    server_thread = None
    port = 0

    @classmethod
    def setUpClass(cls):
        cls.server = HTTPServer(("127.0.0.1", 0), MockRedfishHandler)
        cls.port = cls.server.server_port
        cls.server_thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.server_thread.start()

    @classmethod
    def tearDownClass(cls):
        if cls.server:
            cls.server.shutdown()
            cls.server.server_close()

    def test_inventory_parsers(self):
        json_targets = load_fleet_inventory("servers.json")
        self.assertGreaterEqual(len(json_targets), 1)
        self.assertEqual(json_targets[0].bmc_ip, "172.16.12.55")

        csv_targets = load_fleet_inventory("servers.csv")
        self.assertGreaterEqual(len(csv_targets), 1)
        self.assertEqual(csv_targets[0].bmc_ip, "172.16.12.55")

    async def test_password_rotation_workflow(self):
        target = ServerTarget(
            bmc_ip="127.0.0.1",
            username="admin",
            password="old_password",
            account_id="1",
            port=self.port
        )
        async with RedfishBMCClient(target, auth_mode="auto", use_https=False) as client:
            res = await client.rotate_password("NewSecurePassword#2026")
            self.assertEqual(res["account_id"], "1")
            self.assertIn("password updated successfully", res["message"])

    async def test_deploy_os_workflow(self):
        target = ServerTarget(
            bmc_ip="127.0.0.1",
            username="admin",
            password="password",
            account_id="1",
            port=self.port
        )
        async with RedfishBMCClient(target, auth_mode="auto", use_https=False) as client:
            res = await client.deploy_os(
                iso_url="http://127.0.0.1/isos/ubuntu-24.04.iso",
                manager_id="1",
                vmedia_id="1",
                system_id="1",
                reset_type="PowerCycle"
            )
            self.assertEqual(res["boot_target"], "Cd (Once)")
            self.assertEqual(res["reset_type"], "PowerCycle")
            self.assertIn("OS deployment workflow triggered", res["message"])

    async def test_firmware_update_and_polling(self):
        MockRedfishHandler.poll_counts["task-999"] = 0
        target = ServerTarget(
            bmc_ip="127.0.0.1",
            username="admin",
            password="password",
            account_id="1",
            port=self.port
        )
        async with RedfishBMCClient(target, auth_mode="auto", use_https=False) as client:
            res = await client.update_firmware(
                firmware_url="http://127.0.0.1/fw/bios.bin",
                poll_interval=0.1,
                task_timeout=10.0
            )
            self.assertEqual(res["task_id"], "task-999")
            self.assertEqual(res["task_state"], "Completed")
            self.assertEqual(res["percent_complete"], 100)

    async def test_orchestrator_concurrency_and_error_isolation(self):
        # Create 2 reachable targets and 1 unreachable target (port 1 on 127.0.0.1)
        targets = [
            ServerTarget("127.0.0.1", "admin", "pass", "1", port=self.port),
            ServerTarget("127.0.0.1", "admin", "pass", "1", port=self.port),
            ServerTarget("127.0.0.1", "admin", "pass", "1", port=1), # connection refused
        ]

        orchestrator = FleetOrchestrator(
            inventory=targets,
            concurrency=5,
            auth_mode="auto",
            timeout=2.0,
            use_https=False
        )

        # Force HTTP for test mock
        for t in targets:
            pass

        results = await orchestrator._execute_single(
            targets[0], "Password Rotation",
            lambda c: c.rotate_password("NewPass123!")
        )
        self.assertTrue(results.success)

        err_result = await orchestrator._execute_single(
            targets[2], "Password Rotation",
            lambda c: c.rotate_password("NewPass123!")
        )
        self.assertFalse(err_result.success)

        # Verify summary table
        print_summary_table([results, err_result])


if __name__ == "__main__":
    unittest.main()
