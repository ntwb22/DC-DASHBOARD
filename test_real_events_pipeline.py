"""
Test Suite: Real Redfish Hardware Events Pipeline
=================================================
Verifies all 4 user requirements:
1. Redfish Event Subscription (Webhooks): Auto-registration via POST /redfish/v1/EventService/Subscriptions,
   appropriate Destination, SubscriptionType ('RedfishEvent'), and clean unsubscribe on shutdown.
2. Webhook Receiver Endpoint: FastAPI POST /api/redfish/webhook and /api/events/receiver receive incoming
   BMC JSON payloads, parse real hardware events, record to database, patch health, and broadcast.
3. Real Log Polling Fallback: When webhooks/SSE are inactive, polls /LogServices/EventLog/Entries,
   parsing actual entry IDs to eliminate duplicate processing.
4. Clean SSE Broadcast: Broadcasts only real hardware events with zero mock or randomized data;
   verifies /api/redfish/sse/simulate is disabled.
"""

import asyncio
import json
import time
from http.server import HTTPServer, BaseHTTPRequestHandler
import threading
import httpx

from db import db
from redfish_monitor import redfish_manager, SSERedfishDaemonWorker, get_webhook_destination
from sse_engine import broadcast_event, ws_clients, sse_queues
from redfish_backend import app, active_connections

async def run_pipeline_tests():
    print("=== STEP 1: Database Initialization ===")
    await db.initialize()
    print("Database initialized.")

    print("\n=== STEP 2: Mock Hardware BMC Server Setup ===")
    class MockBMCHardware(BaseHTTPRequestHandler):
        subscriptions = {}
        sub_counter = 0
        log_entries = [
            {
                "Id": "SEL-001",
                "Severity": "Critical",
                "Message": "Power Supply #1 Input Lost",
                "SensorType": "Power",
                "Created": "2026-10-26T12:30:00Z"
            }
        ]

        def log_message(self, format, *args):
            pass

        def do_POST(self):
            content_length = int(self.headers.get("Content-Length", 0))
            body = self.rfile.read(content_length) if content_length > 0 else b""
            data = json.loads(body.decode()) if body else {}

            if self.path == "/redfish/v1/SessionService/Sessions":
                loc = "/redfish/v1/SessionService/Sessions/1"
                resp = json.dumps({"@odata.id": loc, "Id": "1"}).encode()
                self.send_response(201)
                self.send_header("Content-Type", "application/json")
                self.send_header("X-Auth-Token", "bmc-test-token")
                self.send_header("Location", loc)
                self.send_header("Content-Length", str(len(resp)))
                self.end_headers()
                self.wfile.write(resp)

            elif self.path == "/redfish/v1/EventService/Subscriptions":
                MockBMCHardware.sub_counter += 1
                sub_id = str(MockBMCHardware.sub_counter)
                sub_uri = f"/redfish/v1/EventService/Subscriptions/{sub_id}"
                data["@odata.id"] = sub_uri
                data["Id"] = sub_id
                MockBMCHardware.subscriptions[sub_uri] = data

                resp = json.dumps(data).encode()
                self.send_response(201)
                self.send_header("Content-Type", "application/json")
                self.send_header("Location", sub_uri)
                self.send_header("Content-Length", str(len(resp)))
                self.end_headers()
                self.wfile.write(resp)

        def do_GET(self):
            if self.path == "/redfish/v1/EventService/Subscriptions":
                members = [{"@odata.id": uri} for uri in MockBMCHardware.subscriptions.keys()]
                resp = json.dumps({"Members": members}).encode()
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(resp)))
                self.end_headers()
                self.wfile.write(resp)

            elif self.path in MockBMCHardware.subscriptions:
                resp = json.dumps(MockBMCHardware.subscriptions[self.path]).encode()
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(resp)))
                self.end_headers()
                self.wfile.write(resp)

            elif "/LogServices/EventLog/Entries" in self.path or "/LogServices/SEL/Entries" in self.path:
                resp = json.dumps({"Members": MockBMCHardware.log_entries}).encode()
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(resp)))
                self.end_headers()
                self.wfile.write(resp)

            elif self.path in ("/redfish/v1/Systems/1", "/redfish/v1/Systems/Self"):
                resp = json.dumps({"Status": {"Health": "OK"}}).encode()
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(resp)))
                self.end_headers()
                self.wfile.write(resp)
            else:
                self.send_response(404)
                self.end_headers()

        def do_DELETE(self):
            if self.path in MockBMCHardware.subscriptions:
                del MockBMCHardware.subscriptions[self.path]
                self.send_response(204)
                self.end_headers()
            elif "/redfish/v1/SessionService/Sessions" in self.path:
                self.send_response(204)
                self.end_headers()
            else:
                self.send_response(404)
                self.end_headers()

    mock_server = HTTPServer(("127.0.0.1", 0), MockBMCHardware)
    port = mock_server.server_port
    thread = threading.Thread(target=mock_server.serve_forever, daemon=True)
    thread.start()

    bmc_target = f"http://127.0.0.1:{port}"
    server_id = "test-real-node-1"
    await db.save_server(server_id, "Real Node 1", bmc_target, "SM", "admin", "netweb@123")

    try:
        print("\n=== STEP 3: Testing Requirement 1 - Redfish Event Subscription (Webhooks) ===")
        worker = SSERedfishDaemonWorker(server_id, bmc_target, "admin", "netweb@123")
        redfish_manager.workers[server_id] = worker

        sub_success = await worker.subscribe_event_service()
        assert sub_success is True, "Event subscription registration failed"
        assert worker.webhook_active is True, "Worker webhook_active flag should be True"
        assert worker.subscription_uri == "/redfish/v1/EventService/Subscriptions/1"
        assert "/redfish/v1/EventService/Subscriptions/1" in MockBMCHardware.subscriptions

        sub_data = MockBMCHardware.subscriptions["/redfish/v1/EventService/Subscriptions/1"]
        assert sub_data["SubscriptionType"] == "RedfishEvent", "SubscriptionType must be 'RedfishEvent'"
        assert sub_data["Protocol"] == "Redfish", "Protocol must be 'Redfish'"
        assert "api/redfish/webhook" in sub_data["Destination"], "Destination must point to /api/redfish/webhook"
        print(f" Webhook Subscription registered on BMC: {sub_data['Destination']} (URI: {worker.subscription_uri})")

        print("\n=== STEP 4: Testing Requirement 2 - Webhook Receiver Endpoint ===")
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            # 1. Post real hardware event directly from BMC to Webhook Receiver
            real_bmc_event_payload = {
                "@odata.type": "#Event.v1_8_0.Event",
                "Events": [
                    {
                        "EventId": "BMC-EVT-9988",
                        "EventTimestamp": "2026-10-26T12:45:00Z",
                        "Severity": "Critical",
                        "MessageId": "PowerSupply.1.0.PowerSupplyFailure",
                        "Message": "Power Supply #2 output voltage fault detected",
                        "EventType": "Alert",
                        "OriginOfCondition": {"@odata.id": "/redfish/v1/Chassis/1/Power"}
                    }
                ]
            }

            resp = await client.post("/api/redfish/webhook", json=real_bmc_event_payload)
            assert resp.status_code == 200, f"Webhook receiver returned {resp.status_code}"
            assert resp.json().get("events_processed") == 1
            print(" Webhook receiver endpoint processed real BMC event payload successfully.")

            # Verify event was recorded in DB
            logs = await db.get_event_logs(limit=10)
            matched = any("Power Supply #2 output voltage fault" in log["message"] for log in logs)
            assert matched, "Real BMC hardware event was not persisted in database event logs!"
            print(" Real event verified in database event_logs table.")

            # Test alias endpoint /api/events/receiver
            resp_alias = await client.post("/api/events/receiver", json=real_bmc_event_payload)
            assert resp_alias.status_code == 200
            print(" Webhook alias endpoint (/api/events/receiver) verified.")

            # Test /api/redfish/event-subscriptions endpoint
            subs_resp = await client.get("/api/redfish/event-subscriptions")
            assert subs_resp.status_code == 200
            subs_json = subs_resp.json()
            assert any(s["serverId"] == server_id for s in subs_json["subscriptions"])
            print(" Event subscriptions listing API verified.")

        print("\n=== STEP 5: Testing Requirement 3 - Real Log Polling Fallback with ID Deduplication ===")
        # First poll: processes SEL-001
        new_cnt = await worker._execute_real_log_poll()
        assert new_cnt == 1, f"Expected 1 new event from BMC log, got {new_cnt}"
        assert "SEL-001" in worker.processed_log_entry_ids, "SEL-001 must be tracked in processed_log_entry_ids"

        # Subsequent poll: duplicate entry SEL-001 must NOT be processed again
        dup_cnt = await worker._execute_real_log_poll()
        assert dup_cnt == 0, f"Expected 0 new events on re-poll due to ID deduplication, got {dup_cnt}"
        print(" Duplicate event prevention verified: existing entry ID was skipped.")

        # Simulate new hardware log appearing on the BMC
        MockBMCHardware.log_entries.append({
            "Id": "SEL-002",
            "Severity": "Warning",
            "Message": "Chassis Fan 3 RPM below threshold (1200 RPM)",
            "SensorType": "Fan",
            "Created": "2026-10-26T12:50:00Z"
        })

        new_cnt2 = await worker._execute_real_log_poll()
        assert new_cnt2 == 1, f"Expected 1 new event for SEL-002, got {new_cnt2}"
        assert "SEL-002" in worker.processed_log_entry_ids
        print(" Real Log Polling Fallback correctly captured new entry SEL-002 without duplicate processing.")

        print("\n=== STEP 6: Testing Requirement 4 - Clean SSE Broadcast & Zero Mock Data ===")
        # Verify /api/redfish/sse/simulate is disabled
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            sim_resp = await client.post("/api/redfish/sse/simulate", json={"eventType": "FakeTest", "severity": "Critical"})
            assert sim_resp.status_code == 200
            sim_json = sim_resp.json()
            assert sim_json.get("simulated") is False, "Synthetic event simulation must be disabled"
            assert "disabled" in sim_json.get("message", "").lower()
            print(" /api/redfish/sse/simulate correctly rejected synthetic event generation.")

        # Test broadcast_event delivers cleanly
        test_queue = asyncio.Queue()
        sse_queues.add(test_queue)
        await broadcast_event({
            "type": "REDFISH_EVENT",
            "source": "REAL_LOG_POLL",
            "server": bmc_target,
            "message": "Real hardware event broadcast test"
        })
        received_ev = await asyncio.wait_for(test_queue.get(), timeout=2.0)
        assert received_ev["message"] == "Real hardware event broadcast test"
        sse_queues.discard(test_queue)
        print(" Clean broadcast delivered real hardware event without mock data.")

        print("\n=== STEP 7: Testing Clean Unsubscribe on Shutdown ===")
        unsub_ok = await worker.unsubscribe_event_service()
        assert unsub_ok is True
        assert worker.subscription_uri is None
        assert worker.webhook_active is False
        assert len(MockBMCHardware.subscriptions) == 0
        print(" Webhook subscription cleanly deleted on BMC upon shutdown.")

        mock_fault_mode = {"fault": True}
        MockBMCHardware.log_entries.append({"@odata.id": "/redfish/v1/Systems/1/LogServices/EventLog/Entries/SEL-STUB-003"})

        orig_do_get = MockBMCHardware.do_GET

        def extended_do_get(self):
            if self.path == "/redfish/v1/Systems/1/LogServices/EventLog/Entries/SEL-STUB-003":
                resp = json.dumps({
                    "Id": "SEL-STUB-003",
                    "Severity": "Critical",
                    "Message": "Uncorrectable ECC Memory Error on DIMM_A1",
                    "SensorType": "Memory",
                    "Created": "2026-10-26T13:00:00Z"
                }).encode()
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(resp)))
                self.end_headers()
                self.wfile.write(resp)
                return
            if self.path in ("/redfish/v1/Chassis/1/Thermal", "/redfish/v1/Chassis/Self/Thermal"):
                payload = {
                    "Temperatures": [
                        {
                            "Name": "CPU1 Temp",
                            "ReadingCelsius": 92 if mock_fault_mode["fault"] else 42,
                            "UpperThresholdCritical": 85,
                            "Status": {"State": "Enabled", "Health": "Critical" if mock_fault_mode["fault"] else "OK"},
                        }
                    ],
                    "Fans": [
                        {
                            "Name": "FAN1",
                            "Reading": 0 if mock_fault_mode["fault"] else 5400,
                            "Status": {"State": "Enabled" if not mock_fault_mode["fault"] else "UnavailableOffline", "Health": "Critical" if mock_fault_mode["fault"] else "OK"},
                        }
                    ],
                }
                resp = json.dumps(payload).encode()
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(resp)))
                self.end_headers()
                self.wfile.write(resp)
                return
            if self.path in ("/redfish/v1/Chassis/1/Power", "/redfish/v1/Chassis/Self/Power"):
                payload = {
                    "PowerSupplies": [
                        {
                            "Name": "PSU1",
                            "Status": {"State": "Enabled", "Health": "Critical" if mock_fault_mode["fault"] else "OK"},
                        }
                    ]
                }
                resp = json.dumps(payload).encode()
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(resp)))
                self.end_headers()
                self.wfile.write(resp)
                return
            return orig_do_get(self)

        MockBMCHardware.do_GET = extended_do_get

        print("\n=== STEP 8: Testing Proactive Hardware Failure Scan & /api/alerts/scan ===")
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            scan_resp = await client.post("/api/alerts/scan?limit=50")
            assert scan_resp.status_code == 200, f"/api/alerts/scan returned {scan_resp.status_code}"
            scan_data = scan_resp.json()
            assert scan_data.get("success") is True
            alert_msgs = [a["message"] for a in scan_data.get("alerts", [])]
            assert any("Uncorrectable ECC Memory Error" in m for m in alert_msgs), f"Missing expanded stub SEL entry in {alert_msgs}"
            assert any("CPU1 Temp" in m for m in alert_msgs), f"Missing proactive thermal fault in {alert_msgs}"
            assert any("FAN1" in m for m in alert_msgs), f"Missing proactive fan fault in {alert_msgs}"
            assert any("PSU1" in m for m in alert_msgs), f"Missing proactive PSU fault in {alert_msgs}"
            print(" Proactive hardware failure detection + stub SEL expansion verified via /api/alerts/scan!")

            # Verify recovery alerts when hardware returns to OK
            mock_fault_mode["fault"] = False
            rec_resp = await client.post("/api/alerts/scan?limit=50")
            assert rec_resp.status_code == 200
            rec_msgs = [a["message"] for a in rec_resp.json().get("alerts", [])]
            assert any("Recovered:" in m and "PSU1" in m for m in rec_msgs), f"Missing recovery alert in {rec_msgs}"
            print(" Proactive hardware fault recovery alerts verified!")

            # Clean test alerts from DB
            clr_resp = await client.post("/api/local/clear-logs")
            assert clr_resp.status_code == 200
            assert await db.get_event_logs(limit=10) == []
            print(" DB alert log clear verified!")

    finally:
        await redfish_manager.sync_servers([])
        await db.delete_server(server_id)
        mock_server.shutdown()
        mock_server.server_close()

    print("\n[SUCCESS] ALL 4 USER REQUIREMENTS VERIFIED SUCCESSFULLY!")

if __name__ == "__main__":
    asyncio.run(run_pipeline_tests())
