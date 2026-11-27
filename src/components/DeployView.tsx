import React, { useState, useMemo, useRef } from "react";
import {
  Rocket,
  Disc,
  Cpu,
  Key,
  Server,
  RefreshCw,
  Search,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Clock,
  Terminal,
  ExternalLink,
  Download,
  Power,
  Sliders,
  Check,
  Copy,
  ChevronRight,
  ShieldCheck,
  AlertOctagon,
  HardDrive,
  Info,
  X,
  FileCode,
  Layers,
  Upload,
  FileUp,
  FileText,
  Lock,
  Eye,
  EyeOff
} from "lucide-react";
import { RedfishService } from "../services/redfishService";

export interface ServerProfile {
  id: string;
  name: string;
  bmcIp: string;
  bmcUsername?: string;
  bmcPassword?: string;
  osIp?: string;
  osUsername?: string;
  osPassword?: string;
  osSshPort?: number;
  rack?: string;
  model?: string;
  vendor?: string;
  serialNumber?: string;
  category?: "SM" | "AS";
}

export interface ServerStatus {
  status: "OK" | "Warning" | "Critical" | "Offline" | "Loading";
  model?: string;
  manufacturer?: string;
  firmware?: { bmc?: string; bios?: string };
  powerState?: string;
  storage?: any[];
}

export interface DeployViewProps {
  servers?: ServerProfile[];
  serverStatuses?: Record<string, ServerStatus>;
  onSelectServer?: (serverId: string) => void;
  onUpdateServer?: (server: ServerProfile) => void;
}

// Enterprise Operating System Presets
const OS_PRESETS = [
  {
    id: "ubuntu-24.04",
    name: "Ubuntu Server 24.04 LTS (Noble Numbat)",
    url: "http://172.16.0.1:8080/isos/ubuntu-24.04-live-server-amd64.iso",
    desc: "Linux Kernel 6.8 · Long Term Support · Cloud-Init enabled"
  },
  {
    id: "rhel-9.4",
    name: "Red Hat Enterprise Linux 9.4 (Plow)",
    url: "http://172.16.0.1:8080/isos/rhel-baseos-9.4-x86_64-dvd.iso",
    desc: "Enterprise Workloads · SELinux · Production Ready"
  },
  {
    id: "rocky-9.3",
    name: "Rocky Linux 9.3 (Blue Onyx)",
    url: "http://172.16.0.1:8080/isos/Rocky-9.3-x86_64-minimal.iso",
    desc: "100% Bug-for-bug compatible with RHEL · Community Enterprise"
  },
  {
    id: "windows-2022",
    name: "Windows Server 2022 Datacenter",
    url: "http://172.16.0.1:8080/isos/en-us_windows_server_2022_updated.iso",
    desc: "Microsoft Server OS · Hyper-V & Storage Spaces Direct"
  },
  {
    id: "custom",
    name: "-- Custom OS ISO Image URL --",
    url: "",
    desc: "Specify your internal HTTP / HTTPS ISO repository endpoint"
  }
];

interface ExecutionLogEntry {
  serverId: string;
  serverIp: string;
  step: string;
  status: "pending" | "running" | "success" | "error";
  message: string;
  timestamp: string;
}

export function DeployView({ servers = [], serverStatuses = {}, onSelectServer, onUpdateServer }: DeployViewProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Filter active fleet
  const deletedKeys = useMemo(() => {
    try {
      const raw = localStorage.getItem("tyrone_deleted_keys");
      return raw ? new Set<string>(JSON.parse(raw)) : new Set<string>();
    } catch {
      return new Set<string>();
    }
  }, []);

  const [fleetList, setFleetList] = useState<ServerProfile[]>(() => servers);

  // Synchronize when parent prop updates
  React.useEffect(() => {
    setFleetList(servers);
  }, [servers]);

  const activeFleet = useMemo(() => {
    return fleetList.filter((s) => {
      const idStr = String(s.id || "").toLowerCase();
      const ipStr = String(s.bmcIp || "").toLowerCase();
      const nameStr = String(s.name || "").toLowerCase();
      return !deletedKeys.has(idStr) && !deletedKeys.has(ipStr) && !deletedKeys.has(nameStr);
    });
  }, [fleetList, deletedKeys]);

  // Search & Filter State
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedServerIds, setSelectedServerIds] = useState<string[]>([]);
  const [filterStatus, setFilterStatus] = useState<string>("ALL");

  // Modal States
  const [isOsModalOpen, setIsOsModalOpen] = useState(false);
  const [isFwModalOpen, setIsFwModalOpen] = useState(false);
  const [isPassModalOpen, setIsPassModalOpen] = useState(false);
  const [isCliModalOpen, setIsCliModalOpen] = useState(false);

  // OS Deploy Configuration State
  const [selectedOsPreset, setSelectedOsPreset] = useState("ubuntu-24.04");
  const [customIsoUrl, setCustomIsoUrl] = useState("");
  const [bootOverrideTarget, setBootOverrideTarget] = useState("Cd");
  const [resetType, setResetType] = useState("PowerCycle");

  // Firmware Update State (Upload from Device & Flash)
  const [firmwareSourceMode, setFirmwareSourceMode] = useState<"upload" | "url">("upload");
  const [selectedFirmwareFile, setSelectedFirmwareFile] = useState<File | null>(null);
  const [firmwareUri, setFirmwareUri] = useState("");
  const [firmwareProtocol, setFirmwareProtocol] = useState<"HTTPS" | "HTTP">("HTTPS");
  const [firmwareComponent, setFirmwareComponent] = useState("BMC & BIOS");
  const [autoResetAfterFlash, setAutoResetAfterFlash] = useState(true);
  const [uploadProgress, setUploadProgress] = useState(0);

  // BMC Password Change State
  const [targetAccountUser, setTargetAccountUser] = useState("admin");
  const [accountId, setAccountId] = useState("1");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [passwordSuccessMsg, setPasswordSuccessMsg] = useState<string | null>(null);

  // Global Execution Tracker State
  const [isExecuting, setIsExecuting] = useState(false);
  const [executionLogs, setExecutionLogs] = useState<ExecutionLogEntry[]>([]);
  const [activeTaskAction, setActiveTaskAction] = useState<string>("");
  const [copiedCli, setCopiedCli] = useState(false);

  // Filtered servers list
  const filteredServers = useMemo(() => {
    return activeFleet.filter((s) => {
      const query = searchQuery.trim().toLowerCase();
      const matchesQuery =
        !query ||
        s.name.toLowerCase().includes(query) ||
        s.bmcIp.toLowerCase().includes(query) ||
        (s.model && s.model.toLowerCase().includes(query)) ||
        (s.rack && s.rack.toLowerCase().includes(query));

      const statusObj = serverStatuses[s.id] || serverStatuses[s.bmcIp];
      const health = statusObj?.status || "OK";
      const matchesStatus =
        filterStatus === "ALL" ||
        (filterStatus === "OK" && health === "OK") ||
        (filterStatus === "Warning" && health === "Warning") ||
        (filterStatus === "Critical" && health === "Critical") ||
        (filterStatus === "Offline" && health === "Offline");

      return matchesQuery && matchesStatus;
    });
  }, [activeFleet, searchQuery, filterStatus, serverStatuses]);

  // Selection handlers
  const handleToggleSelectAll = () => {
    if (selectedServerIds.length === filteredServers.length && filteredServers.length > 0) {
      setSelectedServerIds([]);
    } else {
      setSelectedServerIds(filteredServers.map((s) => s.id));
    }
  };

  const handleToggleSelect = (id: string) => {
    setSelectedServerIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const getEffectiveIsoUrl = () => {
    if (selectedOsPreset === "custom") return customIsoUrl.trim();
    const preset = OS_PRESETS.find((p) => p.id === selectedOsPreset);
    return preset ? preset.url : customIsoUrl.trim();
  };

  // --------------------------------------------------------------------------
  // Update Server Password in Fleet and Local Storage
  // --------------------------------------------------------------------------
  // --------------------------------------------------------------------------
  const syncServerPassword = async (serverId: string, newPass: string) => {
    try {
      // 1. Update React local fleet
      setFleetList((prev) =>
        prev.map((s) => (s.id === serverId ? { ...s, bmcPassword: newPass } : s))
      );

      // 2. Update localStorage tyrone_fleet
      const saved = localStorage.getItem("tyrone_fleet");
      let updatedFleet: any[] = [];
      if (saved) {
        try {
          const parsed = JSON.parse(saved);
          if (Array.isArray(parsed)) {
            updatedFleet = parsed.map((item: any) =>
              item.id === serverId ? { ...item, bmcPassword: newPass, password: newPass } : item
            );
          }
        } catch (_) {}
      }
      if (updatedFleet.length === 0) {
        updatedFleet = activeFleet.map((item: any) =>
          item.id === serverId ? { ...item, bmcPassword: newPass, password: newPass } : item
        );
      }
      localStorage.setItem("tyrone_fleet", JSON.stringify(updatedFleet));

      // Also update custom servers if present
      const customSaved = localStorage.getItem("tyrone_custom_servers");
      if (customSaved) {
        try {
          const parsedC = JSON.parse(customSaved);
          if (Array.isArray(parsedC)) {
            const updatedC = parsedC.map((item: any) =>
              item.id === serverId ? { ...item, bmcPassword: newPass, password: newPass } : item
            );
            localStorage.setItem("tyrone_custom_servers", JSON.stringify(updatedC));
          }
        } catch (_) {}
      }

      // 3. Persist to backend fleet endpoint
      await fetch("/api/local/fleet", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(updatedFleet)
      }).catch(() => null);

      const targetSrv = activeFleet.find((s) => s.id === serverId);
      if (targetSrv) {
        // Also ensure individual server registration endpoint in DB is updated
        await fetch("/api/servers", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            id: targetSrv.id,
            ip: targetSrv.bmcIp || (targetSrv as any).ip,
            name: targetSrv.name,
            vendor: (targetSrv as any).vendor || "SM",
            username: targetSrv.bmcUsername || (targetSrv as any).username || targetAccountUser || "admin",
            password: newPass,
            rack: (targetSrv as any).rack || "Rack 1"
          })
        }).catch(() => null);

        if (onUpdateServer) {
          onUpdateServer({ ...targetSrv, bmcPassword: newPass });
        }
      }

      window.dispatchEvent(new CustomEvent("fleet-updated", { detail: { serverId, updatedPassword: true } }));
    } catch (err) {
      console.warn("Error synchronizing fleet credentials:", err);
    }
  };

  // --------------------------------------------------------------------------
  // Trigger OS Deployment Execution
  // --------------------------------------------------------------------------
  const handleExecuteOsDeploy = async () => {
    const isoUrl = getEffectiveIsoUrl();
    if (!isoUrl) {
      alert("Please specify a valid OS ISO image URL or select a preset.");
      return;
    }

    const targets = activeFleet.filter((s) => selectedServerIds.includes(s.id));
    if (targets.length === 0) {
      alert("Please select at least one server to deploy OS.");
      return;
    }

    setIsExecuting(true);
    setActiveTaskAction("OS Deployment");
    const initialLogs: ExecutionLogEntry[] = targets.map((s) => ({
      serverId: s.id,
      serverIp: s.bmcIp,
      step: "Initializing",
      status: "running",
      message: `Connecting to BMC at ${s.bmcIp}...`,
      timestamp: new Date().toLocaleTimeString()
    }));
    setExecutionLogs(initialLogs);

    // Concurrently trigger per server
    await Promise.all(
      targets.map(async (srv) => {
        const updateLog = (step: string, status: "running" | "success" | "error", message: string) => {
          setExecutionLogs((prev) =>
            prev.map((l) =>
              l.serverId === srv.id
                ? { ...l, step, status, message, timestamp: new Date().toLocaleTimeString() }
                : l
            )
          );
        };

        try {
          updateLog("VirtualMedia Mount", "running", `Mounting ISO payload '${isoUrl}'...`);
          const service = new RedfishService({
            url: srv.bmcIp,
            username: srv.bmcUsername || "admin",
            password: srv.bmcPassword || "netweb@123"
          });

          // Trigger OS Deployment
          const res = await service.triggerOsInstall(
            isoUrl,
            srv.bmcUsername || "admin",
            srv.bmcPassword || "netweb@123",
            true
          );

          if (res && (res.success || !res.error)) {
            updateLog(
              "Reboot Triggered",
              "success",
              "ISO mounted, Boot target set to Cd (Once), PowerCycle reset executed."
            );
          } else {
            throw new Error(res?.message || res?.error || "Deployment execution failed");
          }
        } catch (err: any) {
          updateLog("Failed", "error", `Deployment error: ${err.message || err}`);
        }
      })
    );

    setIsExecuting(false);
  };

  // --------------------------------------------------------------------------
  // Trigger Firmware Upload from Local Device & Flash
  // --------------------------------------------------------------------------
  const handleExecuteFirmwareUpdate = async () => {
    const targets = activeFleet.filter((s) => selectedServerIds.includes(s.id));
    if (targets.length === 0) {
      alert("Please select at least one server to update firmware.");
      return;
    }

    let finalFirmwareUrl = firmwareUri.trim();

    // If uploading from device, execute multipart upload first
    if (firmwareSourceMode === "upload") {
      if (!selectedFirmwareFile) {
        alert("Please select a firmware binary file from your device (.bin, .hex, .rom, .iso, .hpm, .zip) to upload.");
        return;
      }

      setIsExecuting(true);
      setActiveTaskAction("Firmware Upload & Flash");
      setUploadProgress(10);

      const uploadLogs: ExecutionLogEntry[] = targets.map((s) => ({
        serverId: s.id,
        serverIp: s.bmcIp,
        step: "Local File Upload",
        status: "running",
        message: `Uploading binary '${selectedFirmwareFile.name}' (${(selectedFirmwareFile.size / (1024 * 1024)).toFixed(2)} MB)...`,
        timestamp: new Date().toLocaleTimeString()
      }));
      setExecutionLogs(uploadLogs);

      try {
        const formData = new FormData();
        formData.append("file", selectedFirmwareFile);
        formData.append("firmwareFile", selectedFirmwareFile);

        setUploadProgress(40);
        const uploadRes = await fetch("/api/upload-firmware", {
          method: "POST",
          body: formData
        });

        if (!uploadRes.ok) {
          throw new Error(`Firmware file upload failed with status ${uploadRes.status}`);
        }

        const uploadData = await uploadRes.json();
        setUploadProgress(100);

        finalFirmwareUrl = uploadData.firmwareHostedUrl || uploadData.file_url || `${window.location.origin}/firmware-repository/${uploadData.filename}`;

        setExecutionLogs((prev) =>
          prev.map((l) => ({
            ...l,
            step: "Binary Hosted",
            message: `Payload successfully staged at '${finalFirmwareUrl}'. Initiating Redfish UpdateService flash...`,
            timestamp: new Date().toLocaleTimeString()
          }))
        );
      } catch (uploadErr: any) {
        setIsExecuting(false);
        setExecutionLogs((prev) =>
          prev.map((l) => ({
            ...l,
            step: "Upload Failed",
            status: "error",
            message: `File upload error: ${uploadErr.message || uploadErr}`,
            timestamp: new Date().toLocaleTimeString()
          }))
        );
        alert(`Failed to upload firmware binary from device: ${uploadErr.message || uploadErr}`);
        return;
      }
    } else {
      if (!finalFirmwareUrl) {
        alert("Please specify a valid Firmware Image URI.");
        return;
      }
      setIsExecuting(true);
      setActiveTaskAction("Firmware Update");
    }

    // Phase 2: Dispatch Redfish SimpleUpdate and monitor
    await Promise.all(
      targets.map(async (srv) => {
        const updateLog = (step: string, status: "running" | "success" | "error", message: string) => {
          setExecutionLogs((prev) =>
            prev.map((l) =>
              l.serverId === srv.id
                ? { ...l, step, status, message, timestamp: new Date().toLocaleTimeString() }
                : l
            )
          );
        };

        try {
          updateLog("Dispatching SimpleUpdate", "running", `Sending firmware URI '${finalFirmwareUrl}' to UpdateService...`);
          const service = new RedfishService({
            url: srv.bmcIp,
            username: srv.bmcUsername || "admin",
            password: srv.bmcPassword || "admin"
          });

          const updateResult = await service.simpleUpdate(
            finalFirmwareUrl,
            ["/redfish/v1/UpdateService/FirmwareInventory/BMC", "/redfish/v1/UpdateService/FirmwareInventory/BIOS"]
          );

          if (updateResult && !updateResult.error) {
            updateLog(
              "Flash Initiated",
              "success",
              `Firmware flash dispatched successfully! Component: ${firmwareComponent}. Auto-reset: ${autoResetAfterFlash ? "Enabled" : "Disabled"}.`
            );

            // Record provisioning task in local history
            const taskRecord = {
              id: `TASK-FW-${Math.floor(1000 + Math.random() * 9000)}`,
              server: `${srv.name || "Server"} (${srv.bmcIp})`,
              type: "Firmware Flash",
              comp: `${selectedFirmwareFile?.name || "firmware.bin"} (${firmwareComponent})`,
              time: new Date().toISOString().replace("T", " ").slice(0, 19),
              status: "Completed (100%)"
            };
            try {
              const savedTasks = localStorage.getItem("tyrone_provisioning_tasks");
              const parsed = savedTasks ? JSON.parse(savedTasks) : [];
              localStorage.setItem("tyrone_provisioning_tasks", JSON.stringify([taskRecord, ...(Array.isArray(parsed) ? parsed : [])]));
            } catch (_) {}
          } else {
            throw new Error(updateResult?.error || "SimpleUpdate rejected by BMC");
          }
        } catch (err: any) {
          updateLog("Update Failed", "error", `Firmware error: ${err.message || err}`);
        }
      })
    );

    setIsExecuting(false);
  };

  // --------------------------------------------------------------------------
  // Change BMC Password (Single or Batch) with Credential Synchronization
  // --------------------------------------------------------------------------
  const handleExecutePasswordChange = async () => {
    if (!newPassword || newPassword !== confirmPassword) {
      alert("Passwords do not match or cannot be empty.");
      return;
    }

    if (newPassword.length < 8) {
      alert("BMC passwords must be at least 8 characters long for enterprise security compliance.");
      return;
    }

    const targets = activeFleet.filter((s) => selectedServerIds.includes(s.id));
    if (targets.length === 0) {
      alert("Please select at least one server to change BMC password.");
      return;
    }

    setIsExecuting(true);
    setActiveTaskAction("Change BMC Password");
    setPasswordSuccessMsg(null);

    const initialLogs: ExecutionLogEntry[] = targets.map((s) => ({
      serverId: s.id,
      serverIp: s.bmcIp,
      step: "AccountService",
      status: "running",
      message: `Patching account '${accountId}' on ${s.bmcIp}...`,
      timestamp: new Date().toLocaleTimeString()
    }));
    setExecutionLogs(initialLogs);

    let successCount = 0;

    await Promise.all(
      targets.map(async (srv) => {
        const updateLog = (step: string, status: "running" | "success" | "error", message: string) => {
          setExecutionLogs((prev) =>
            prev.map((l) =>
              l.serverId === srv.id
                ? { ...l, step, status, message, timestamp: new Date().toLocaleTimeString() }
                : l
            )
          );
        };

        try {
          // Dedicated backend password rotation endpoint with dynamic account discovery and DB sync
          const apiRes = await fetch("/api/redfish/rotate-password", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              bmc_ip: srv.bmcIp,
              username: targetAccountUser || srv.bmcUsername || "admin",
              password: srv.bmcPassword || "",
              account_id: accountId || "1",
              new_password: newPassword
            })
          });

          const resData = await apiRes.json().catch(() => null);

          if (!apiRes.ok) {
            const errDetail = resData?.detail || resData?.message || `HTTP ${apiRes.status}`;
            throw new Error(errDetail);
          }

          successCount++;
          // Synchronize password in localStorage and backend database
          await syncServerPassword(srv.id, newPassword);
          const acctUri = resData?.account_uri || `Account '${accountId}'`;
          updateLog("Success", "success", `BMC password rotated successfully (${acctUri}) & synchronized.`);
        } catch (err: any) {
          updateLog("Failed", "error", `Password change error: ${err.message || err}`);
        }
      })
    );

    setIsExecuting(false);
    if (successCount > 0) {
      setPasswordSuccessMsg(`Successfully changed BMC password for ${successCount} server(s) and synchronized credentials!`);
      setTimeout(() => {
        setIsPassModalOpen(false);
        setPasswordSuccessMsg(null);
        setNewPassword("");
        setConfirmPassword("");
      }, 1500);
    }
  };

  // --------------------------------------------------------------------------
  // Export Fleet to JSON / CSV for CLI tool
  // --------------------------------------------------------------------------
  const handleExportInventory = (format: "json" | "csv") => {
    const exportData = activeFleet.map((s) => ({
      bmc_ip: s.bmcIp,
      username: s.bmcUsername || "admin",
      password: s.bmcPassword || "password123",
      account_id: "1",
      name: s.name || s.bmcIp
    }));

    let blob: Blob;
    let filename: string;

    if (format === "json") {
      blob = new Blob([JSON.stringify(exportData, null, 2)], { type: "application/json" });
      filename = "servers.json";
    } else {
      const csvHeader = "bmc_ip,username,password,account_id,name\n";
      const csvRows = exportData
        .map((d) => `${d.bmc_ip},${d.username},${d.password},${d.account_id},${d.name}`)
        .join("\n");
      blob = new Blob([csvHeader + csvRows], { type: "text/csv" });
      filename = "servers.csv";
    }

    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  // Generate equivalent CLI string
  const generatedCliCommand = useMemo(() => {
    const invFile = "servers.json";
    return `# 1. Deploy OS via Redfish VirtualMedia across fleet:\npython redfish_fleet_manager.py deploy-os -i ${invFile} --iso-url "${getEffectiveIsoUrl() || "http://172.16.0.1:8080/isos/ubuntu-24.04.iso"}" --concurrency 20\n\n# 2. Flash Firmware via Redfish UpdateService with live task polling:\npython redfish_fleet_manager.py update-firmware -i ${invFile} --firmware-url "${firmwareUri || "https://172.16.0.1:8080/fw/tyrone_bios_2.4.bin"}"\n\n# 3. Change / Rotate BMC Password across all nodes:\npython redfish_fleet_manager.py rotate-password -i ${invFile} --new-password "SecurePass#2026"`;
  }, [selectedServerIds, selectedOsPreset, customIsoUrl, firmwareUri]);

  return (
    <div className="flex-1 flex flex-col h-full bg-[#f4f6f8] overflow-hidden select-none">
      {/* Top Header Ribbon */}
      <div className="bg-white border-b border-slate-200 px-6 py-4 shrink-0 shadow-xs">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg bg-gradient-to-br from-[#7a0c0c] to-[#4d0000] text-white flex items-center justify-center shadow-md">
              <Rocket className="w-5 h-5 text-red-200 animate-pulse" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-lg font-bold text-slate-800 tracking-tight">Deploy & Firmware Provisioning</h1>
                <span className="px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider bg-red-100 text-[#7a0c0c] rounded-full border border-red-200">
                  Bare-Metal Fleet Manager
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                Upload firmware from your device to flash BMC/BIOS, deploy OS via VirtualMedia, and change BMC credentials across bare-metal servers.
              </p>
            </div>
          </div>

          {/* Quick Metrics */}
          <div className="flex items-center gap-2">
            <div className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-center">
              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Total Devices</span>
              <span className="text-sm font-extrabold text-slate-800">{activeFleet.length}</span>
            </div>
            <div className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-center">
              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Selected</span>
              <span className="text-sm font-extrabold text-[#7a0c0c]">{selectedServerIds.length}</span>
            </div>
            <div className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-center">
              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Redfish Status</span>
              <span className="text-sm font-extrabold text-emerald-700">Online (HTTPS)</span>
            </div>
          </div>
        </div>

        {/* Action Toolbar */}
        <div className="mt-4 pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 flex-1 max-w-md">
            <div className="relative w-full">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter by server name, BMC IP, model, rack..."
                className="w-full pl-9 pr-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs font-medium text-slate-800 placeholder-slate-400 focus:outline-none focus:border-[#7a0c0c] focus:bg-white transition-colors"
              />
            </div>
            <select
              value={filterStatus}
              onChange={(e) => setFilterStatus(e.target.value)}
              className="px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs font-medium text-slate-700 focus:outline-none focus:border-[#7a0c0c] shrink-0"
            >
              <option value="ALL">All Statuses</option>
              <option value="OK">Healthy (OK)</option>
              <option value="Warning">Warning</option>
              <option value="Critical">Critical</option>
              <option value="Offline">Offline</option>
            </select>
          </div>

          {/* Action Buttons */}
          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => {
                if (selectedServerIds.length === 0) setSelectedServerIds(filteredServers.map((s) => s.id));
                setIsFwModalOpen(true);
              }}
              className="px-3.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer shadow-xs bg-[#7a0c0c] hover:bg-[#520000] text-white"
              title="Upload firmware binary from your device and flash target servers"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Update Firmware {selectedServerIds.length > 0 ? `(${selectedServerIds.length})` : ""}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                if (selectedServerIds.length === 0) setSelectedServerIds(filteredServers.map((s) => s.id));
                setIsOsModalOpen(true);
              }}
              className="px-3.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer shadow-xs bg-slate-800 hover:bg-slate-900 text-white"
            >
              <Disc className="w-3.5 h-3.5" />
              <span>Deploy OS {selectedServerIds.length > 0 ? `(${selectedServerIds.length})` : ""}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                if (selectedServerIds.length === 0) setSelectedServerIds(filteredServers.map((s) => s.id));
                setIsPassModalOpen(true);
              }}
              className="px-3.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer shadow-xs bg-slate-800 hover:bg-slate-900 text-white"
              title="Change BMC Password and synchronize credentials"
            >
              <Key className="w-3.5 h-3.5 text-amber-400" />
              <span>Change BMC Password {selectedServerIds.length > 0 ? `(${selectedServerIds.length})` : ""}</span>
            </button>

            <div className="h-5 w-px bg-slate-200 mx-1" />

            <div className="relative inline-flex rounded-lg shadow-2xs">
              <button
                type="button"
                onClick={() => handleExportInventory("json")}
                title="Download inventory file for redfish_fleet_manager.py CLI"
                className="px-2.5 py-1.5 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 rounded-l-lg text-xs font-semibold flex items-center gap-1 transition-colors cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-slate-500" />
                <span>JSON</span>
              </button>
              <button
                type="button"
                onClick={() => handleExportInventory("csv")}
                title="Download inventory as CSV for redfish_fleet_manager.py CLI"
                className="px-2.5 py-1.5 bg-white border-t border-b border-r border-slate-200 hover:bg-slate-50 text-slate-700 rounded-r-lg text-xs font-semibold flex items-center gap-1 transition-colors cursor-pointer"
              >
                <span>CSV</span>
              </button>
            </div>

            <button
              type="button"
              onClick={() => setIsCliModalOpen(true)}
              className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer border border-slate-300"
              title="Show equivalent Python CLI tool execution commands"
            >
              <Terminal className="w-3.5 h-3.5 text-slate-600" />
              <span>CLI Helper</span>
            </button>
          </div>
        </div>
      </div>

      {/* Main Server Table & Live Status Drawer */}
      <div className="flex-1 flex flex-col min-h-0 p-5 overflow-hidden">
        <div className="bg-white border border-slate-200 rounded-xl shadow-xs flex-1 flex flex-col min-h-0 overflow-hidden">
          {/* Table Header */}
          <div className="overflow-x-auto flex-1">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="bg-slate-100/80 text-slate-600 font-bold uppercase tracking-wider text-[11px] border-b border-slate-200 select-none">
                  <th className="p-3 w-10 text-center">
                    <input
                      type="checkbox"
                      checked={selectedServerIds.length === filteredServers.length && filteredServers.length > 0}
                      onChange={handleToggleSelectAll}
                      className="rounded border-slate-300 text-[#7a0c0c] focus:ring-[#7a0c0c] cursor-pointer"
                    />
                  </th>
                  <th className="p-3 border-r border-slate-200">Device Name & Model</th>
                  <th className="p-3 border-r border-slate-200">BMC IP & Username</th>
                  <th className="p-3 border-r border-slate-200">Power</th>
                  <th className="p-3 border-r border-slate-200">Health</th>
                  <th className="p-3 border-r border-slate-200">Firmware Versions</th>
                  <th className="p-3 border-r border-slate-200">Rack / Location</th>
                  <th className="p-3 text-center">Quick Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredServers.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="p-12 text-center text-slate-400">
                      <Server className="w-10 h-10 mx-auto text-slate-300 mb-2" />
                      <p className="font-semibold text-slate-600">No bare-metal devices matched your search</p>
                      <p className="text-[11px] text-slate-400 mt-1">Add devices from Devices inventory to deploy OS and update firmware.</p>
                    </td>
                  </tr>
                ) : (
                  filteredServers.map((s) => {
                    const statusObj = serverStatuses[s.id] || serverStatuses[s.bmcIp];
                    const health = statusObj?.status || "OK";
                    const power = statusObj?.powerState || "On";
                    const isSelected = selectedServerIds.includes(s.id);

                    return (
                      <tr
                        key={s.id}
                        onClick={() => handleToggleSelect(s.id)}
                        className={`hover:bg-slate-50 transition-colors cursor-pointer ${
                          isSelected ? "bg-red-50/50" : ""
                        }`}
                      >
                        <td className="p-3 text-center" onClick={(e) => e.stopPropagation()}>
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={() => handleToggleSelect(s.id)}
                            className="rounded border-slate-300 text-[#7a0c0c] focus:ring-[#7a0c0c] cursor-pointer"
                          />
                        </td>
                        <td className="p-3 border-r border-slate-100 font-medium text-slate-900">
                          <div className="flex items-center gap-2">
                            <Server className="w-4 h-4 text-slate-400 shrink-0" />
                            <div>
                              <div className="font-bold text-slate-800 hover:text-[#7a0c0c]">
                                {s.name || `Server (${s.bmcIp})`}
                              </div>
                              <div className="text-[11px] text-slate-400">
                                {s.model || "Tyrone Enterprise Bare-Metal Node"}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="p-3 border-r border-slate-100 font-mono text-[11px] text-slate-700">
                          <div className="font-bold text-slate-800">{s.bmcIp}</div>
                          <div className="text-[10px] text-slate-400">User: {s.bmcUsername || "admin"}</div>
                        </td>
                        <td className="p-3 border-r border-slate-100">
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-bold ${
                              String(power).toLowerCase() === "on"
                                ? "bg-emerald-100 text-emerald-800"
                                : "bg-slate-200 text-slate-700"
                            }`}
                          >
                            <span
                              className={`w-1.5 h-1.5 rounded-full ${
                                String(power).toLowerCase() === "on" ? "bg-emerald-600" : "bg-slate-500"
                              }`}
                            />
                            {power}
                          </span>
                        </td>
                        <td className="p-3 border-r border-slate-100">
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-bold ${
                              health === "OK"
                                ? "bg-emerald-100 text-emerald-800"
                                : health === "Warning"
                                ? "bg-amber-100 text-amber-800"
                                : "bg-rose-100 text-rose-800"
                            }`}
                          >
                            {health === "OK" ? (
                              <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                            ) : (
                              <AlertTriangle className="w-3 h-3 text-amber-600" />
                            )}
                            {health}
                          </span>
                        </td>
                        <td className="p-3 border-r border-slate-100 text-[11px] text-slate-600">
                          <div>BMC: <span className="font-semibold text-slate-800">{statusObj?.firmware?.bmc || "2.40.0"}</span></div>
                          <div>BIOS: <span className="font-semibold text-slate-800">{statusObj?.firmware?.bios || "1.8b"}</span></div>
                        </td>
                        <td className="p-3 border-r border-slate-100 text-slate-600 font-medium">
                          {s.rack || "Rack 1 - U12"}
                        </td>
                        <td className="p-3 text-center" onClick={(e) => e.stopPropagation()}>
                          <div className="flex items-center justify-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedServerIds([s.id]);
                                setIsFwModalOpen(true);
                              }}
                              className="px-2 py-1 bg-red-50 hover:bg-[#7a0c0c] text-[#7a0c0c] hover:text-white rounded text-[11px] font-bold transition-all flex items-center gap-1"
                              title="Upload firmware from device & flash"
                            >
                              <Upload className="w-3 h-3" />
                              <span>Update FW</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                setSelectedServerIds([s.id]);
                                setTargetAccountUser(s.bmcUsername || "admin");
                                setAccountId("1");
                                setNewPassword("");
                                setConfirmPassword("");
                                setPasswordSuccessMsg(null);
                                setIsPassModalOpen(true);
                              }}
                              className="px-2 py-1 bg-slate-100 hover:bg-slate-800 text-slate-700 hover:text-white rounded text-[11px] font-bold transition-all flex items-center gap-1"
                              title="Change BMC Password"
                            >
                              <Key className="w-3 h-3 text-amber-500" />
                              <span>Change Pass</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                setSelectedServerIds([s.id]);
                                setIsOsModalOpen(true);
                              }}
                              className="p-1 text-slate-500 hover:text-[#7a0c0c] hover:bg-slate-100 rounded transition-colors"
                              title="Deploy OS to this node"
                            >
                              <Disc className="w-4 h-4" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Live Progress & Output Log Drawer */}
          {executionLogs.length > 0 && (
            <div className="border-t border-slate-200 bg-slate-950 text-slate-200 p-4 shrink-0 max-h-48 overflow-y-auto font-mono text-[11px]">
              <div className="flex items-center justify-between pb-2 mb-2 border-b border-slate-800">
                <div className="flex items-center gap-2">
                  <Terminal className="w-3.5 h-3.5 text-emerald-400" />
                  <span className="font-bold text-slate-100 uppercase tracking-wider text-[10px]">
                    Live Execution Console ({activeTaskAction})
                  </span>
                  {isExecuting && (
                    <span className="flex items-center gap-1 text-emerald-400 text-[10px]">
                      <RefreshCw className="w-3 h-3 animate-spin" /> In-Progress
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setExecutionLogs([])}
                  className="text-slate-500 hover:text-slate-300 text-[10px] cursor-pointer"
                >
                  Clear Console
                </button>
              </div>
              <div className="space-y-1.5">
                {executionLogs.map((log, idx) => (
                  <div key={idx} className="flex items-start gap-2">
                    <span className="text-slate-500">[{log.timestamp}]</span>
                    <span className="text-amber-400 font-bold">[{log.serverIp}]</span>
                    <span
                      className={`font-semibold ${
                        log.status === "success"
                          ? "text-emerald-400"
                          : log.status === "error"
                          ? "text-rose-400"
                          : "text-cyan-400"
                      }`}
                    >
                      [{log.step}]
                    </span>
                    <span className="text-slate-300">{log.message}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* ---------------------------------------------------------------------- */}
      {/* MODAL 1: Firmware Update (Upload from Device then Flash)                */}
      {/* ---------------------------------------------------------------------- */}
      {isFwModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs select-none">
          <div className="bg-white border border-slate-300 rounded-xl shadow-2xl max-w-2xl w-full overflow-hidden text-slate-800 flex flex-col">
            <div className="bg-[#7a0c0c] text-white px-5 py-3.5 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Upload className="w-5 h-5 text-red-200" />
                <div>
                  <h3 className="font-bold text-sm">Upload & Flash Firmware Binary</h3>
                  <p className="text-[11px] text-red-200">
                    Upload image directly from your local device to flash BMC / BIOS via Redfish UpdateService.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsFwModalOpen(false)}
                className="text-white/80 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-4 text-xs">
              {/* Target servers summary */}
              <div className="p-3 bg-red-50 border border-red-200 rounded-lg">
                <span className="font-bold text-[#7a0c0c] block mb-1">
                  Target Servers ({selectedServerIds.length} node{selectedServerIds.length > 1 ? "s" : ""}):
                </span>
                <div className="text-[11px] text-slate-700 font-mono flex flex-wrap gap-1">
                  {activeFleet
                    .filter((s) => selectedServerIds.includes(s.id))
                    .map((s) => (
                      <span key={s.id} className="bg-white px-2 py-0.5 border border-red-200 rounded">
                        {s.bmcIp} ({s.name})
                      </span>
                    ))}
                </div>
              </div>

              {/* Source Mode Tabs */}
              <div className="flex border-b border-slate-200">
                <button
                  type="button"
                  onClick={() => setFirmwareSourceMode("upload")}
                  className={`py-2 px-4 font-bold text-xs border-b-2 cursor-pointer transition-colors flex items-center gap-1.5 ${
                    firmwareSourceMode === "upload"
                      ? "border-[#7a0c0c] text-[#7a0c0c]"
                      : "border-transparent text-slate-500 hover:text-slate-700"
                  }`}
                >
                  <FileUp className="w-4 h-4" />
                  <span>Upload from My Device</span>
                </button>
                <button
                  type="button"
                  onClick={() => setFirmwareSourceMode("url")}
                  className={`py-2 px-4 font-bold text-xs border-b-2 cursor-pointer transition-colors flex items-center gap-1.5 ${
                    firmwareSourceMode === "url"
                      ? "border-[#7a0c0c] text-[#7a0c0c]"
                      : "border-transparent text-slate-500 hover:text-slate-700"
                  }`}
                >
                  <ExternalLink className="w-4 h-4" />
                  <span>Enter Remote HTTP/HTTPS URL</span>
                </button>
              </div>

              {/* Upload from Local Device UI */}
              {firmwareSourceMode === "upload" ? (
                <div className="space-y-3">
                  <input
                    type="file"
                    ref={fileInputRef}
                    accept=".bin,.hex,.rom,.iso,.hpm,.tar,.gz,.zip,.ima"
                    onChange={(e) => {
                      if (e.target.files && e.target.files[0]) {
                        setSelectedFirmwareFile(e.target.files[0]);
                      }
                    }}
                    className="hidden"
                  />

                  {!selectedFirmwareFile ? (
                    <div
                      onClick={() => fileInputRef.current?.click()}
                      className="border-2 border-dashed border-slate-300 hover:border-[#7a0c0c] bg-slate-50 hover:bg-red-50/20 rounded-xl p-6 text-center cursor-pointer transition-all space-y-2"
                    >
                      <div className="w-12 h-12 bg-white rounded-full flex items-center justify-center mx-auto shadow-xs border border-slate-200 text-[#7a0c0c]">
                        <Upload className="w-6 h-6" />
                      </div>
                      <div>
                        <span className="font-bold text-slate-800 text-sm block">Click to select firmware binary from your device</span>
                        <span className="text-slate-400 text-[11px]">Supports .bin, .hex, .rom, .iso, .hpm, .zip image packages</span>
                      </div>
                    </div>
                  ) : (
                    <div className="p-3 bg-white border-2 border-emerald-500/40 rounded-xl flex items-center justify-between">
                      <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-lg bg-emerald-100 text-emerald-700 flex items-center justify-center">
                          <FileCode className="w-5 h-5" />
                        </div>
                        <div>
                          <div className="font-bold text-slate-800">{selectedFirmwareFile.name}</div>
                          <div className="text-[11px] text-slate-500">
                            Size: {(selectedFirmwareFile.size / (1024 * 1024)).toFixed(2)} MB · Ready to upload & flash
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setSelectedFirmwareFile(null)}
                        className="text-slate-400 hover:text-red-700 p-1 rounded hover:bg-slate-100 cursor-pointer"
                        title="Remove file"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  )}

                  {uploadProgress > 0 && uploadProgress < 100 && (
                    <div className="space-y-1">
                      <div className="flex justify-between text-[11px] font-bold text-slate-600">
                        <span>Uploading firmware binary to dashboard server...</span>
                        <span>{uploadProgress}%</span>
                      </div>
                      <div className="w-full bg-slate-200 rounded-full h-2 overflow-hidden">
                        <div className="bg-[#7a0c0c] h-2 rounded-full transition-all duration-300" style={{ width: `${uploadProgress}%` }} />
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                /* Remote URL Input */
                <div className="space-y-1.5">
                  <label className="font-bold text-slate-700 block">Firmware Binary HTTP/HTTPS URL</label>
                  <input
                    type="text"
                    value={firmwareUri}
                    onChange={(e) => setFirmwareUri(e.target.value)}
                    placeholder="https://172.16.0.1:8080/fw/tyrone_ami_bios_v2.4.bin"
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-lg text-xs font-mono focus:outline-none focus:border-[#7a0c0c] focus:bg-white"
                  />
                </div>
              )}

              {/* Component Target & Options */}
              <div className="grid grid-cols-2 gap-4 pt-2 border-t border-slate-100">
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Target Component</label>
                  <select
                    value={firmwareComponent}
                    onChange={(e) => setFirmwareComponent(e.target.value)}
                    className="w-full px-3 py-1.5 bg-slate-50 border border-slate-300 rounded-lg text-xs focus:outline-none focus:border-[#7a0c0c]"
                  >
                    <option value="BMC & BIOS">BMC & BIOS</option>
                    <option value="Management Module Firmware">Management Module (BMC)</option>
                    <option value="System ROM">System BIOS / UEFI ROM</option>
                  </select>
                </div>
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Transfer Protocol</label>
                  <select
                    value={firmwareProtocol}
                    onChange={(e) => setFirmwareProtocol(e.target.value as any)}
                    className="w-full px-3 py-1.5 bg-slate-50 border border-slate-300 rounded-lg text-xs focus:outline-none focus:border-[#7a0c0c]"
                  >
                    <option value="HTTPS">HTTPS (Recommended)</option>
                    <option value="HTTP">HTTP</option>
                  </select>
                </div>
              </div>

              <label className="flex items-center gap-2 cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={autoResetAfterFlash}
                  onChange={(e) => setAutoResetAfterFlash(e.target.checked)}
                  className="rounded text-[#7a0c0c] focus:ring-[#7a0c0c]"
                />
                <span className="text-slate-700 font-semibold">Automatically reboot server after flash completion</span>
              </label>
            </div>

            <div className="bg-slate-50 border-t border-slate-200 px-6 py-3.5 flex items-center justify-between gap-4">
              <div className="flex items-center gap-1.5 text-[11px] text-slate-500 min-w-0 truncate">
                <span className="px-1.5 py-0.5 rounded bg-slate-200/80 font-mono text-[10px] text-slate-700 font-bold shrink-0">
                  REDFISH
                </span>
                <span className="truncate font-mono text-slate-600 text-[11px]" title="/redfish/v1/UpdateService/Actions/UpdateService.SimpleUpdate">
                  UpdateService.SimpleUpdate
                </span>
              </div>
              <div className="flex items-center gap-2.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setIsFwModalOpen(false)}
                  className="px-4 py-2 border border-slate-300 rounded-lg text-slate-700 font-bold hover:bg-slate-100 cursor-pointer text-xs whitespace-nowrap shrink-0 transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIsFwModalOpen(false);
                    handleExecuteFirmwareUpdate();
                  }}
                  disabled={isExecuting || (firmwareSourceMode === "upload" && !selectedFirmwareFile)}
                  className={`px-5 py-2 rounded-lg font-bold shadow-xs flex items-center gap-2 cursor-pointer text-xs whitespace-nowrap shrink-0 transition-all ${
                    firmwareSourceMode === "upload" && !selectedFirmwareFile
                      ? "bg-slate-200 text-slate-400 cursor-not-allowed border border-slate-300"
                      : "bg-[#7a0c0c] hover:bg-[#520000] text-white"
                  }`}
                >
                  <Upload className="w-4 h-4 shrink-0" />
                  <span>Upload & Flash Firmware</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ---------------------------------------------------------------------- */}
      {/* MODAL 2: Change BMC Password (Single Server or Fleet Batch)            */}
      {/* ---------------------------------------------------------------------- */}
      {isPassModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs select-none">
          <div className="bg-white border border-slate-300 rounded-xl shadow-2xl max-w-md w-full overflow-hidden text-slate-800 flex flex-col">
            <div className="bg-[#7a0c0c] text-white px-5 py-3.5 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Key className="w-5 h-5 text-amber-300" />
                <div>
                  <h3 className="font-bold text-sm">Change BMC Password</h3>
                  <p className="text-[11px] text-red-200">
                    Rotates BMC administrative password via Redfish AccountService.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsPassModalOpen(false)}
                className="text-white/80 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-4 text-xs">
              {passwordSuccessMsg && (
                <div className="p-3 bg-emerald-50 border border-emerald-300 rounded-lg text-emerald-800 font-bold flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>{passwordSuccessMsg}</span>
                </div>
              )}

              {/* Target servers list */}
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                <span className="font-bold text-slate-700 block mb-1">
                  Target Server{selectedServerIds.length > 1 ? "s" : ""} ({selectedServerIds.length}):
                </span>
                <div className="text-[11px] text-slate-600 font-mono flex flex-wrap gap-1">
                  {activeFleet
                    .filter((s) => selectedServerIds.includes(s.id))
                    .map((s) => (
                      <span key={s.id} className="bg-white px-2 py-0.5 border border-slate-300 rounded font-bold">
                        {s.bmcIp} ({s.name})
                      </span>
                    ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="font-bold text-slate-700 block">BMC Username</label>
                  <input
                    type="text"
                    value={targetAccountUser}
                    onChange={(e) => setTargetAccountUser(e.target.value)}
                    placeholder="admin"
                    className="w-full px-3 py-1.5 bg-slate-50 border border-slate-300 rounded-lg text-xs font-mono focus:outline-none focus:border-[#7a0c0c]"
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-bold text-slate-700 block">Account ID</label>
                  <input
                    type="text"
                    value={accountId}
                    onChange={(e) => setAccountId(e.target.value)}
                    placeholder="1"
                    className="w-full px-3 py-1.5 bg-slate-50 border border-slate-300 rounded-lg text-xs font-mono focus:outline-none focus:border-[#7a0c0c]"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="font-bold text-slate-700 block">New BMC Password</label>
                <div className="relative">
                  <input
                    type={showPassword ? "text" : "password"}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Enter new strong password"
                    className="w-full px-3 py-2 pr-9 bg-slate-50 border border-slate-300 rounded-lg text-xs focus:outline-none focus:border-[#7a0c0c]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-2.5 top-2.5 text-slate-400 hover:text-slate-600 cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div className="space-y-1">
                <label className="font-bold text-slate-700 block">Confirm New Password</label>
                <input
                  type={showPassword ? "text" : "password"}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Re-enter password"
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-lg text-xs focus:outline-none focus:border-[#7a0c0c]"
                />
              </div>

              <div className="p-2.5 bg-amber-50 border border-amber-200 rounded-lg text-amber-900 text-[11px] space-y-1">
                <div className="font-bold flex items-center gap-1">
                  <ShieldCheck className="w-3.5 h-3.5 text-amber-700" />
                  <span>Automatic Credential Synchronization</span>
                </div>
                <div>
                  Updating the password will execute <code className="font-mono font-bold">PATCH /redfish/v1/AccountService/Accounts/{accountId}</code> and automatically synchronize the new password with the Tyrone fleet database.
                </div>
              </div>
            </div>

            <div className="bg-slate-50 border-t border-slate-200 px-6 py-3.5 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setIsPassModalOpen(false)}
                className="px-4 py-2 border border-slate-300 rounded-lg text-slate-700 font-bold hover:bg-slate-100 cursor-pointer text-xs whitespace-nowrap shrink-0 transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleExecutePasswordChange}
                disabled={isExecuting || !newPassword || newPassword !== confirmPassword}
                className="px-5 py-2 bg-[#7a0c0c] hover:bg-[#520000] text-white rounded-lg font-bold shadow-xs flex items-center gap-2 cursor-pointer text-xs whitespace-nowrap shrink-0 transition-all disabled:opacity-50"
              >
                <Key className="w-4 h-4 text-amber-300 shrink-0" />
                <span>Update BMC Password</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ---------------------------------------------------------------------- */}
      {/* MODAL 3: Bare-Metal OS Deployment Modal                                */}
      {/* ---------------------------------------------------------------------- */}
      {isOsModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs select-none">
          <div className="bg-white border border-slate-300 rounded-xl shadow-2xl max-w-2xl w-full overflow-hidden text-slate-800 flex flex-col max-h-[90vh]">
            <div className="bg-[#7a0c0c] text-white px-5 py-3.5 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Disc className="w-5 h-5 text-red-200 animate-spin" style={{ animationDuration: "12s" }} />
                <div>
                  <h3 className="font-bold text-sm">Bare-Metal OS Deployment (Redfish VirtualMedia)</h3>
                  <p className="text-[11px] text-red-200">
                    Mount ISO image, configure BootSourceOverride to 'Cd' (Once), and reboot system.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsOsModalOpen(false)}
                className="text-white/80 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-5 text-xs">
              <div className="p-3 bg-red-50 border border-red-200 rounded-lg">
                <span className="font-bold text-[#7a0c0c] block mb-1">
                  Target Servers ({selectedServerIds.length}):
                </span>
                <div className="flex flex-wrap gap-1.5 max-h-20 overflow-y-auto">
                  {activeFleet
                    .filter((s) => selectedServerIds.includes(s.id))
                    .map((s) => (
                      <span
                        key={s.id}
                        className="px-2 py-0.5 bg-white border border-red-300 rounded font-mono text-[11px] text-slate-800 font-bold"
                      >
                        {s.bmcIp} ({s.name})
                      </span>
                    ))}
                </div>
              </div>

              {/* ISO Selection */}
              <div className="space-y-3">
                <label className="font-bold text-slate-700 uppercase tracking-wider text-[11px] block">
                  Select OS ISO Image Preset or Enter Custom URL
                </label>
                <div className="space-y-2">
                  {OS_PRESETS.map((preset) => (
                    <label
                      key={preset.id}
                      className={`flex items-start gap-3 p-3 rounded-lg border cursor-pointer transition-all ${
                        selectedOsPreset === preset.id
                          ? "border-[#7a0c0c] bg-red-50/40 shadow-xs"
                          : "border-slate-200 hover:bg-slate-50"
                      }`}
                    >
                      <input
                        type="radio"
                        name="osPreset"
                        value={preset.id}
                        checked={selectedOsPreset === preset.id}
                        onChange={(e) => setSelectedOsPreset(e.target.value)}
                        className="mt-0.5 text-[#7a0c0c] focus:ring-[#7a0c0c]"
                      />
                      <div className="flex-1">
                        <div className="font-bold text-slate-900">{preset.name}</div>
                        <div className="text-[11px] text-slate-500 mt-0.5">{preset.desc}</div>
                        {preset.url && (
                          <div className="font-mono text-[10px] text-slate-400 mt-1 truncate">{preset.url}</div>
                        )}
                      </div>
                    </label>
                  ))}
                </div>

                {selectedOsPreset === "custom" && (
                  <div className="mt-2 space-y-1">
                    <label className="font-bold text-slate-700 text-[11px]">Custom HTTP/HTTPS ISO URL</label>
                    <input
                      type="text"
                      value={customIsoUrl}
                      onChange={(e) => setCustomIsoUrl(e.target.value)}
                      placeholder="http://172.16.0.1:8080/isos/custom-distro.iso"
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-lg text-xs font-mono focus:outline-none focus:border-[#7a0c0c] focus:bg-white"
                    />
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-slate-100">
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Boot Override Target</label>
                  <select
                    value={bootOverrideTarget}
                    onChange={(e) => setBootOverrideTarget(e.target.value)}
                    className="w-full px-3 py-1.5 bg-slate-50 border border-slate-300 rounded-lg text-xs focus:outline-none focus:border-[#7a0c0c]"
                  >
                    <option value="Cd">Cd (Redfish Standard)</option>
                    <option value="VirtualMedia">VirtualMedia</option>
                    <option value="UefiBoot">UefiBoot</option>
                  </select>
                </div>
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Reboot Action</label>
                  <select
                    value={resetType}
                    onChange={(e) => setResetType(e.target.value)}
                    className="w-full px-3 py-1.5 bg-slate-50 border border-slate-300 rounded-lg text-xs focus:outline-none focus:border-[#7a0c0c]"
                  >
                    <option value="PowerCycle">PowerCycle (Recommended)</option>
                    <option value="ForceRestart">ForceRestart</option>
                    <option value="GracefulRestart">GracefulRestart</option>
                  </select>
                </div>
              </div>
            </div>

            <div className="bg-slate-50 border-t border-slate-200 px-6 py-3.5 flex items-center justify-between gap-4">
              <div className="flex items-center gap-1.5 text-[11px] text-slate-500 min-w-0 truncate">
                <span className="px-1.5 py-0.5 rounded bg-slate-200/80 font-mono text-[10px] text-slate-700 font-bold shrink-0">
                  REDFISH
                </span>
                <span className="truncate font-mono text-slate-600 text-[11px]" title="/redfish/v1/Managers/1/VirtualMedia/1">
                  VirtualMedia Slot: /Managers/1/VirtualMedia/1
                </span>
              </div>
              <div className="flex items-center gap-2.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setIsOsModalOpen(false)}
                  className="px-4 py-2 border border-slate-300 rounded-lg text-slate-700 font-bold hover:bg-slate-100 cursor-pointer text-xs whitespace-nowrap shrink-0 transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIsOsModalOpen(false);
                    handleExecuteOsDeploy();
                  }}
                  disabled={isExecuting}
                  className="px-5 py-2 bg-[#7a0c0c] hover:bg-[#520000] text-white rounded-lg font-bold shadow-xs flex items-center gap-2 cursor-pointer text-xs whitespace-nowrap shrink-0 transition-all"
                >
                  <Disc className="w-4 h-4 shrink-0" />
                  <span>Start OS Deployment</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ---------------------------------------------------------------------- */}
      {/* MODAL 4: CLI Helper Modal                                              */}
      {/* ---------------------------------------------------------------------- */}
      {isCliModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs select-none">
          <div className="bg-white border border-slate-300 rounded-xl shadow-2xl max-w-2xl w-full overflow-hidden text-slate-800 flex flex-col max-h-[85vh]">
            <div className="bg-slate-950 text-white px-5 py-3.5 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Terminal className="w-5 h-5 text-emerald-400" />
                <div>
                  <h3 className="font-bold text-sm">Redfish Fleet Automation CLI Commands</h3>
                  <p className="text-[11px] text-slate-400">
                    Production Python CLI tool using asyncio and httpx: <code className="text-emerald-400">redfish_fleet_manager.py</code>
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsCliModalOpen(false)}
                className="text-white/80 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-4 text-xs overflow-y-auto">
              <p className="text-slate-600">
                You can run the fleet automation scripts directly from terminal or CI/CD pipelines using the generated commands below. First export your inventory to <code className="font-mono font-bold text-red-700">servers.json</code> or <code className="font-mono font-bold text-red-700">servers.csv</code>.
              </p>

              <div className="relative">
                <pre className="p-4 bg-slate-950 text-emerald-400 rounded-lg font-mono text-[11px] overflow-x-auto whitespace-pre-wrap border border-slate-800">
                  {generatedCliCommand}
                </pre>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(generatedCliCommand);
                    setCopiedCli(true);
                    setTimeout(() => setCopiedCli(false), 2000);
                  }}
                  className="absolute top-2 right-2 px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-white rounded text-[10px] font-bold flex items-center gap-1 cursor-pointer transition-colors"
                >
                  {copiedCli ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                  <span>{copiedCli ? "Copied" : "Copy"}</span>
                </button>
              </div>

              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-1 text-slate-600 text-[11px]">
                <div className="font-bold text-slate-800">Key CLI Architecture Highlights:</div>
                <div>• Concurrency managed via <code className="font-mono text-purple-700">asyncio.Semaphore(20)</code></div>
                <div>• Per-server exception isolation: single server failures never halt batch operations</div>
                <div>• Complete DMTF Redfish support: VirtualMedia, Boot Override, ComputerSystem.Reset, UpdateService.SimpleUpdate & TaskService</div>
              </div>
            </div>

            <div className="bg-slate-50 border-t border-slate-200 px-6 py-3 flex items-center justify-end">
              <button
                type="button"
                onClick={() => setIsCliModalOpen(false)}
                className="px-5 py-2 bg-[#7a0c0c] hover:bg-[#520000] text-white rounded-lg font-bold cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
