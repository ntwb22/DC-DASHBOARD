"""
Self-Contained Runnable Assert-Based Test Suite
Validating:
1. Double-Path URI Bug Prevention (normalize_redfish_url)
2. Concurrent Hardware Inventory Collection Speed & Graceful Non-Critical Subsection Fallback
"""

import asyncio
import json
import logging
import time
import threading
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
from typing import Dict, Any

from redfish_backend import normalize_redfish_url as backend_norm
from redfish_hardware_inventory import normalize_redfish_url as hw_norm, RedfishHardwareCollector
from async_collector import normalize_redfish_url as async_norm

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(name)s: %(message)s")
logger = logging.getLogger("TestUriConcurrency")

def test_uri_normalization():
    print("\n--- [TEST 1] Testing URL Normalization & Double-Path Prevention ---")

    test_cases = [
        # (url_or_ip, path, expected_suffix)
        ("192.168.1.100", "/redfish/v1/Systems/1", "https://192.168.1.100/redfish/v1/Systems/1"),
        ("https://192.168.1.100/", "/redfish/v1/Chassis/1", "https://192.168.1.100/redfish/v1/Chassis/1"),
        ("https://192.168.1.100/redfish/v1", "/redfish/v1/Chassis/1", "https://192.168.1.100/redfish/v1/Chassis/1"),
        ("https://192.168.1.100/redfish/v1/", "/redfish/v1/redfish/v1/Systems/1", "https://192.168.1.100/redfish/v1/Systems/1"),
        ("https://192.168.1.100/redfish/v1", "redfish/v1/Managers/1", "https://192.168.1.100/redfish/v1/Managers/1"),
        ("https://192.168.1.100:8443/redfish/v1/", "Managers/1", "https://192.168.1.100:8443/redfish/v1/Managers/1"),
        ("192.168.1.100", "https://192.168.1.100/redfish/v1/Systems/1", "https://192.168.1.100/redfish/v1/Systems/1"),
        ("https://192.168.1.100/redfish/v1", "/redfish/v1/Systems/1?$expand=Members", "https://192.168.1.100/redfish/v1/Systems/1?$expand=Members"),
        ("/redfish/v1/Systems/1", "Processors", "/redfish/v1/Systems/1/Processors"),
        ("/redfish/v1/Systems/1", "/redfish/v1/Processors", "/redfish/v1/Systems/1/Processors"),
        ("/redfish/v1/redfish/v1/Systems/1/Processors", "", "/redfish/v1/Systems/1/Processors"),
        ("192.168.1.50:9000", "/redfish/v1//SessionService///Sessions/", "https://192.168.1.50:9000/redfish/v1/SessionService/Sessions"),
    ]

    for norm_fn, fn_name in [(backend_norm, "redfish_backend"), (hw_norm, "redfish_hardware_inventory"), (async_norm, "async_collector")]:
        for base, path, expected in test_cases:
            result = norm_fn(base, path)
            assert result == expected, f"[{fn_name}] Failed: {base} + {path} -> {result} (expected: {expected})"
            assert "/redfish/v1/redfish/v1" not in result, f"[{fn_name}] Double-path detected: {result}"
        print(f" [OK] All URL normalization cases passed for {fn_name}")

class MockConcurrentBMC(BaseHTTPRequestHandler):
    """
    Simulates a Redfish BMC with 100ms artificial latency on each hardware subsection
    to prove that concurrent asyncio.gather achieves ~100-200ms collection rather than
    sequential 600ms+ collection.
    """
    def log_message(self, format, *args):
        pass

    def do_POST(self):
        if "/SessionService/Sessions" in self.path:
            body = json.dumps({"@odata.id": "/redfish/v1/SessionService/Sessions/1", "Id": "1"}).encode()
            self.send_response(201)
            self.send_header("Content-Type", "application/json")
            self.send_header("X-Auth-Token", "mock-token-concurrent-123")
            self.send_header("Location", "/redfish/v1/SessionService/Sessions/1")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

    def do_GET(self):
        p = self.path

        if p == "/redfish/v1/Systems":
            body = json.dumps({"Members": [{"@odata.id": "/redfish/v1/Systems/1"}]}).encode()
        elif p == "/redfish/v1/Chassis":
            body = json.dumps({"Members": [{"@odata.id": "/redfish/v1/Chassis/1"}]}).encode()
        elif p == "/redfish/v1/Systems/1":
            body = json.dumps({
                "Id": "1",
                "Model": "Tyrone Ultra Server",
                "Processors": {"@odata.id": "/redfish/v1/Systems/1/Processors"},
                "Memory": {"@odata.id": "/redfish/v1/Systems/1/Memory"},
                "Storage": {"@odata.id": "/redfish/v1/Systems/1/Storage"}
            }).encode()
        elif p == "/redfish/v1/Chassis/1":
            body = json.dumps({
                "Id": "1",
                "PCIeDevices": {"@odata.id": "/redfish/v1/Chassis/1/PCIeDevices"},
                "Thermal": {"@odata.id": "/redfish/v1/Chassis/1/Thermal"},
                "Power": {"@odata.id": "/redfish/v1/Chassis/1/Power"}
            }).encode()

        # Sub-components with 100ms artificial delay each:
        elif "/Processors" in p:
            time.sleep(0.1)
            body = json.dumps({
                "Members": [
                    {"Id": "CPU0", "Model": "Intel Xeon Platinum 8480+", "TotalCores": 56, "MaxSpeedMHz": 3800, "Status": {"State": "Enabled", "Health": "OK"}}
                ]
            }).encode()
        elif "/Memory" in p:
            time.sleep(0.1)
            body = json.dumps({
                "Members": [
                    {"Id": "DIMM_A1", "CapacityMiB": 65536, "MemoryDeviceType": "DDR5", "OperatingSpeedMhz": 4800, "Manufacturer": "Samsung", "Status": {"State": "Enabled", "Health": "OK"}}
                ]
            }).encode()
        elif "/Storage" in p:
            time.sleep(0.1)
            body = json.dumps({
                "Members": [
                    {
                        "Id": "RAID_Ctrl_1",
                        "Name": "MegaRAID 9560-16i",
                        "Drives": [
                            {"Id": "Disk0", "Model": "Micron 7450 PRO 3.84TB", "CapacityBytes": 3840755982336, "MediaType": "SSD", "Protocol": "NVMe", "Status": {"Health": "OK"}}
                        ]
                    }
                ]
            }).encode()
        elif "/PCIeDevices" in p:
            time.sleep(0.1)
            body = json.dumps({
                "Members": [
                    {"Id": "GPU1", "Name": "NVIDIA H100 80GB HBM3", "Manufacturer": "NVIDIA", "Model": "H100"}
                ]
            }).encode()
        elif "/Thermal" in p:
            time.sleep(0.1)
            body = json.dumps({
                "Temperatures": [
                    {"Name": "CPU0 Temp", "ReadingCelsius": 42.0, "UpperThresholdCritical": 85.0, "Status": {"Health": "OK"}}
                ],
                "Fans": [
                    {"FanName": "SysFan 1", "CurrentReading": 4500, "Status": {"Health": "OK"}}
                ]
            }).encode()
        elif "/Power" in p:
            time.sleep(0.1)
            # Intentionally simulate a 500 error on non-critical power subsection to verify graceful failure!
            self.send_response(500)
            self.end_headers()
            return
        else:
            self.send_response(404)
            self.end_headers()
            return

        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

async def test_concurrent_inventory_collection():
    print("\n--- [TEST 2] Testing Concurrent Hardware Inventory Collection & Cache ---")

    mock_server = ThreadingHTTPServer(("127.0.0.1", 0), MockConcurrentBMC)
    port = mock_server.server_port
    srv_thread = threading.Thread(target=mock_server.serve_forever, daemon=True)
    srv_thread.start()

    try:
        collector = RedfishHardwareCollector(bmc_ip=f"http://127.0.0.1:{port}", username="admin", password="password")

        t_start = time.perf_counter()
        inv = await collector.get_full_inventory(force_refresh=True)
        elapsed_sec = time.perf_counter() - t_start

        print(f" Full concurrent inventory collected in: {elapsed_sec:.3f}s")

        # 6 subsections * 100ms latency each = 600ms if sequential.
        # Concurrently, it should finish in < 400ms!
        assert elapsed_sec < 0.55, f"Inventory collection was too slow ({elapsed_sec:.3f}s). Subcomponents should run concurrently!"
        assert inv["cached"] is False

        # Verify parsed sub-components
        assert len(inv["processors"]) == 1, f"Expected 1 processor, got {len(inv['processors'])}"
        assert inv["processors"][0]["model"] == "Intel Xeon Platinum 8480+"
        assert len(inv["memory"]) == 1, f"Expected 1 memory module, got {len(inv['memory'])}"
        assert inv["memory"][0]["capacity_gib"] == 64.0
        assert len(inv["raid_controllers"]) == 1
        assert len(inv["physical_drives"]) == 1
        assert len(inv["pcie_devices"]) == 1
        assert inv["pcie_devices"][0]["name"] == "NVIDIA H100 80GB HBM3"
        assert len(inv["thermal"]["temperatures"]) == 1

        # Verify Graceful Fallback: Non-critical Power returned 500, but did not crash collection
        assert "power" in inv
        assert inv["power"]["power_supplies"] == []
        assert inv["power"]["power_consumed_watts"] == 0
        print(" [OK] Non-critical hardware subsection (Power 500 failure) gracefully failed without blocking collection.")

        # Test Cache Hit prioritization
        t_cache_start = time.perf_counter()
        cached_inv = await collector.get_full_inventory(force_refresh=False)
        cache_elapsed_sec = time.perf_counter() - t_cache_start

        assert cached_inv["cached"] is True
        assert cache_elapsed_sec < 0.01, f"Cache retrieval was too slow: {cache_elapsed_sec:.4f}s"
        assert cached_inv["processors"][0]["model"] == "Intel Xeon Platinum 8480+"
        print(f" [OK] Cache Hit verified: retrieved in {cache_elapsed_sec * 1000:.2f}ms (instant response)")

        print(" [OK] Concurrent Hardware Inventory collection test passed!")
    finally:
        mock_server.shutdown()
        mock_server.server_close()

def main():
    test_uri_normalization()
    asyncio.run(test_concurrent_inventory_collection())
    print("\n=======================================================")
    print(" ALL URI & CONCURRENCY VERIFICATION CHECKS PASSED! ")
    print("=======================================================\n")

if __name__ == "__main__":
    main()
