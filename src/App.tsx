import React, { useState, useEffect } from "react";
import { ServerInventory } from "./components/ServerInventory";
import { RedfishService, validateBmcCredentials, extractPowerTelemetrySummary } from "./services/redfishService";
import { Dashboard } from "./components/Dashboard";
import { GlobalInventory, GLOBAL_INVENTORY_CACHE_STORE } from "./components/GlobalInventory";
import { HierarchyView } from "./components/HierarchyView";
import { EventsView } from "./components/EventsView";
import { ReliabilityView } from "./components/ReliabilityView";
import { DeployView } from "./components/DeployView";
import { NetworkPortsView } from "./components/NetworkPortsView";
import { parseSelEventMessage } from "./utils";
import { SustainabilityView } from "./components/SustainabilityView";
import { ReportsView } from "./components/ReportsView";
import { SettingsView } from "./components/SettingsView";
import { DashboardChatbot } from "./components/DashboardChatbot";
import { AboutModal } from "./components/AboutModal";
import { UserGuideModal } from "./components/UserGuideModal";
import { ReleaseNotesModal } from "./components/ReleaseNotesModal";
import { AddDeviceModal } from "./components/AddDeviceModal";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { telemetryWsService } from "./services/websocketService";


import {
  Database,
  ArrowLeft,
  Server,
  Network,
  RefreshCw,
  Info,
  Activity,
  Eye,
  EyeOff,
  Trash2,
  ShieldAlert,
  AlertTriangle,
  Play,
  Download,
  Copy,
  Check,
  Terminal,
  X,
  Plus,
  Pencil,
  LayoutGrid,
  Layers,
  Cpu,
  Zap,
  BarChart3,
  Bot,
  ChevronDown,
  ChevronRight,
  ChevronsRight,
  ChevronLeft,
  Menu,
  Search,
  User,
  LogOut,
  HelpCircle,
  HardDrive,
  Bell,
  AlertOctagon,
  CheckCircle2,
  SlidersHorizontal,
  Heart,
  HeartPulse,
  ClipboardCheck,
  Sparkles,
  FileBarChart,
  FileText,
  Lock,
  Key,
  Settings,
  ClipboardList,
  Smartphone,
  Rocket,
  Globe
} from "lucide-react";
import { motion, AnimatePresence } from "motion/react";

interface ServerProfile {
  id: string;
  name: string;
  bmcIp: string;
  bmcUsername?: string;
  bmcPassword?: string;
  osIp?: string;
  osUsername?: string;
  osPassword?: string;
  osSshPort?: number;
  isCustom?: boolean;
  rack?: string;
  weight?: string;
  weightKg?: string;
  size?: string;
  sizeU?: string;
  deratedPowerW?: number | string;
  powerW?: number | string;
  serialNumber?: string;
  model?: string;
  vendor?: string;
  memory?: string | number;
  category?: "SM" | "AS";
  chassisUri?: string;
  specs?: any;
  bmcFw?: string;
  bmcVersion?: string;
  biosVersion?: string;
  cpuCount?: string | number;
  totalMemory?: string | number;
}

interface HardwareLog {
  id: string;
  type: "NIC" | "HBA" | "Power" | "Thermal";
  message: string;
  severity: "OK" | "Warning" | "Critical";
  timestamp: string;
  server: string;
}

const validateBmc = async (ip: string, user: string, pass: string): Promise<void> => {
  const cleanIp = ip.trim();
  if (!cleanIp || cleanIp.toLowerCase() === "demo" || cleanIp.toLowerCase() === "demo-server.local" || cleanIp === "DEMO_MODE") {
    throw new Error("Connection Failed: Unable to ping or reach server.");
  }
  let targetUrl = cleanIp.startsWith("http") ? cleanIp : `https://${cleanIp}`;

  if (targetUrl.endsWith("/")) {
    targetUrl = targetUrl.slice(0, -1);
  }

  const rootUrl = `${targetUrl}/redfish/v1/`;
  const systemsUrl = `${targetUrl}/redfish/v1/Systems`;

  let b64;
  try {
    b64 = btoa(`${user.trim()}:${pass}`);
  } catch (err) {
    throw new Error("Invalid username/password characters for encoding.");
  }

  try {
    const response1 = await fetch("/api/redfish/proxy", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        url: rootUrl,
        method: "GET",
        headers: {
          "Authorization": `Basic ${b64}`
        }
      })
    });

    if (!response1.ok) {
      if (response1.status === 401 || response1.status === 403) {
        throw new Error("Authentication Failed: Incorrect BMC Username or Password.");
      }
      throw new Error(`Connection Failed: Unable to ping or reach server at ${cleanIp}.`);
    }

    const response2 = await fetch("/api/redfish/proxy", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        url: systemsUrl,
        method: "GET",
        headers: {
          "Authorization": `Basic ${b64}`
        }
      })
    });

    if (!response2.ok) {
      if (response2.status === 401 || response2.status === 403) {
        throw new Error("Authentication Failed: Incorrect BMC Username or Password.");
      }
      throw new Error(`Connection Failed: Unable to ping or reach server at ${cleanIp}.`);
    }
  } catch (err: any) {
    if (err.message && (err.message.includes("Authentication Failed") || err.message.includes("Connection Failed") || err.message.includes("Incorrect"))) {
      throw err;
    }
    throw new Error(`Connection Failed: Target IP ${cleanIp} did not respond or ping failed.`);
  }
};

const normalizeTabId = (
  rawTab: string
): "dashboard" | "hierarchy" | "global_inventory" | "sustainability" | "reliability" | "deploy" | "network_ports" | "events" | "reports" | "settings" | "inventory_details" => {
  if (!rawTab) return "dashboard";
  const clean = rawTab.replace(/^#/, "").trim().toLowerCase();
  if (clean === "devices" || clean === "global_inventory" || clean === "inventory") return "global_inventory";
  if (clean === "hierarchy") return "hierarchy";
  if (clean === "dashboard") return "dashboard";
  if (clean === "sustainability") return "sustainability";
  if (clean === "reliability") return "reliability";
  if (clean === "deploy" || clean === "firmware") return "deploy";
  if (clean === "network_ports" || clean === "network" || clean === "ports") return "network_ports";
  if (clean === "events") return "events";
  if (clean === "reports") return "reports";
  if (clean === "settings") return "settings";
  if (clean === "inventory_details" || clean === "device_details") return "inventory_details";
  return "dashboard";
};

export default function App() {
  // Authentication State for Login / Logout
  const [isLoggedIn, setIsLoggedIn] = useState<boolean>(() => {
    try {
      return localStorage.getItem("tyrone_authenticated") === "true";
    } catch {
      return true;
    }
  });
  const [loginUsername, setLoginUsername] = useState<string>(() => {
    try {
      return localStorage.getItem("tyrone_user") || "admin";
    } catch {
      return "admin";
    }
  });
  const [loginPassword, setLoginPassword] = useState<string>("admin");
  const [showLoginPassword, setShowLoginPassword] = useState<boolean>(false);
  const [loginError, setLoginError] = useState<string | null>(null);

  // Default fallback servers - MUST BE EMPTY to prevent querying unadded or deleted servers
  const defaultServersList: ServerProfile[] = [];

  const [servers, setServers] = useState<ServerProfile[]>(() => {
    try {
      const saved = localStorage.getItem("tyrone_fleet");
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          const deletedKeys = (() => {
            try {
              const raw = localStorage.getItem("tyrone_deleted_keys");
              return raw ? new Set<string>(JSON.parse(raw)) : new Set<string>();
            } catch { return new Set<string>(); }
          })();

          const staleIPs = new Set(["172.16.12.142", "172.16.15.202", "172.16.15.237", "172.16.12.250"]);
          const filtered = parsed
            .filter((item: any) => {
              const k1 = String(item.id || "").toLowerCase().trim();
              const rawIp = String(item.bmcIp || item.ip || "").toLowerCase().trim();
              const cleanIp = rawIp.replace(/^https?:\/\//, '').replace(/:.*$/, '').trim();
              const k3 = String(item.name || "").toLowerCase().trim();
              if (deletedKeys.has(k1) || deletedKeys.has(rawIp) || deletedKeys.has(cleanIp) || deletedKeys.has(k3) || staleIPs.has(item.bmcIp || item.ip)) return false;
              for (const dk of deletedKeys) {
                if (!dk) continue;
                if (cleanIp && (dk === cleanIp || dk.includes(cleanIp) || cleanIp.includes(dk))) return false;
                if (k1 && (dk === k1 || k1.replace(/^(srv-|fleet-|server-)/, '') === dk)) return false;
              }
              return true;
            })
            .map((item: any) => ({
              ...item,
              id: item.id || `srv-${item.bmcIp || item.ip}`,
              name: item.name || `Server (${item.bmcIp || item.ip})`,
              bmcIp: item.bmcIp || item.ip,
              bmcUsername: item.bmcUsername || item.username || (item.bmcIp === "172.16.12.50" ? "ADMIN" : "admin"),
              bmcPassword: item.bmcPassword || item.password || (item.bmcIp === "172.16.12.50" ? "ADMIN" : (item.bmcIp === "172.16.12.55" ? "netweb@123" : "netweb@123")),
              osIp: item.osIp || item.bmcIp || item.ip,
              weight: item.weight || item.weightKg || "22.8 kg",
              weightKg: item.weightKg || item.weight || "22.8 kg",
              size: item.size || item.sizeU || "2U",
              sizeU: item.sizeU || item.size || "2U",
              deratedPowerW: item.deratedPowerW || item.powerW || 750,
              powerW: item.powerW || item.deratedPowerW || 750,
              isCustom: true,
              rack: item.rack || "",
              specs: item.specs,
              bmcFw: item.bmcFw || item.bmcVersion || item.bmc,
              bmcVersion: item.bmcVersion || item.bmcFw || item.bmc,
              biosVersion: item.biosVersion || item.bios,
              cpuCount: item.cpuCount || item.specs?.cpu,
              totalMemory: item.totalMemory || item.specs?.memory,
            }));
          try {
            localStorage.setItem("tyrone_fleet", JSON.stringify(filtered));
          } catch (_) { }
          return filtered;
        }
      }
      return [];
    } catch {
      return [];
    }
  });

  const [activeServerId, setActiveServerId] = useState<string>("");
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  // Active Tab View State matching sidebar with URL hash sync
  const [activeTab, setActiveTabState] = useState<
    "dashboard" | "hierarchy" | "global_inventory" | "sustainability" | "reliability" | "deploy" | "network_ports" | "events" | "reports" | "settings" | "inventory_details"
  >(() => {
    if (typeof window !== "undefined" && window.location.hash) {
      return normalizeTabId(window.location.hash);
    }
    return "dashboard";
  });

  const setActiveTab = (tab: string) => {
    const normalized = normalizeTabId(tab);
    setActiveTabState(normalized);
    if (typeof window !== "undefined") {
      const hash = normalized === "global_inventory" ? "devices" : normalized;
      if (window.location.hash !== `#${hash}`) {
        window.history.replaceState(null, "", `#${hash}`);
      }
    }
  };

  // Sidebar Devices Submenu Expansion State
  const [isDevicesExpanded, setIsDevicesExpanded] = useState<boolean>(true);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem("tyrone_sidebar_collapsed") === "true";
    } catch {
      return false;
    }
  });

  const toggleSidebarCollapse = () => {
    setIsSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem("tyrone_sidebar_collapsed", String(next));
      } catch (_) { }
      return next;
    });
  };

  const [copiedCommand, setCopiedCommand] = useState<boolean>(false);
  const [showChatbot, setShowChatbot] = useState<boolean>(false);

  const resolveAccountTypeForUsername = (uname: string): "User" | "Admin" => {
    try {
      const saved = localStorage.getItem("tyrone_console_users");
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          const match = parsed.find((u: any) => u?.username === uname);
          if (match) {
            return (match.accountType === "User" || match.role === "User") ? "User" : "Admin";
          }
        }
      }
    } catch (_) { }
    return "Admin";
  };

  const [activeAccountType, setActiveAccountType] = useState<"User" | "Admin">(() => {
    const uname = (() => {
      try { return localStorage.getItem("tyrone_user") || "admin"; } catch { return "admin"; }
    })();
    return resolveAccountTypeForUsername(uname);
  });
  const isReadOnlyUser = activeAccountType === "User";

  useEffect(() => {
    const syncAccountType = () => {
      setActiveAccountType(resolveAccountTypeForUsername(loginUsername || "admin"));
    };
    syncAccountType();
    window.addEventListener("console-users-updated", syncAccountType);
    return () => window.removeEventListener("console-users-updated", syncAccountType);
  }, [loginUsername]);

  // Add Node State
  const [showAddNodeModal, setShowAddNodeModal] = useState<boolean>(false);
  const [nodeName, setNodeName] = useState<string>("");
  const [nodeBmcIp, setNodeBmcIp] = useState<string>("");
  const [nodeBmcUsername, setNodeBmcUsername] = useState<string>("admin");
  const [nodeBmcPassword, setNodeBmcPassword] = useState<string>("netweb@123");
  const [nodeOsIp, setNodeOsIp] = useState<string>("");
  const [nodeOsUsername, setNodeOsUsername] = useState<string>("root");
  const [nodeOsPassword, setNodeOsPassword] = useState<string>("root");
  const [nodeOsSshPort, setNodeOsSshPort] = useState<number>(22);
  const [isSubmittingNode, setIsSubmittingNode] = useState<boolean>(false);
  const [nodeFormError, setNodeFormError] = useState<string | null>(null);

  // Edit Node State
  const [showEditNodeModal, setShowEditNodeModal] = useState<boolean>(false);
  const [editNodeId, setEditNodeId] = useState<string>("");
  const [editNodeName, setEditNodeName] = useState<string>("");
  const [editNodeBmcIp, setEditNodeBmcIp] = useState<string>("");
  const [editNodeBmcUsername, setEditNodeBmcUsername] = useState<string>("");
  const [editNodeBmcPassword, setEditNodeBmcPassword] = useState<string>("");
  const [editNodeWeight, setEditNodeWeight] = useState<string>("22.8 kg");
  const [editNodeSize, setEditNodeSize] = useState<string>("2U");
  const [editNodeDeratedPowerW, setEditNodeDeratedPowerW] = useState<string>("750");
  const [editNodeRack, setEditNodeRack] = useState<string>("Rack 1");
  const [showEditPassword, setShowEditPassword] = useState<boolean>(false);

  // Help Dropdown & Modals State
  const [isHelpDropdownOpen, setIsHelpDropdownOpen] = useState<boolean>(false);
  const [isUserPopoverOpen, setIsUserPopoverOpen] = useState<boolean>(false);
  const [userIp, setUserIp] = useState<string | null>(null);
  const [loadingIp, setLoadingIp] = useState<boolean>(false);
  const [copiedIp, setCopiedIp] = useState<boolean>(false);

  const fetchUserIp = async () => {
    setLoadingIp(true);
    try {
      const res = await fetch("/api/user-ip");
      if (res.ok) {
        const data = await res.json();
        if (data && data.ip) {
          setUserIp(data.ip);
          setLoadingIp(false);
          return;
        }
      }
    } catch { }

    if (window.location.hostname && window.location.hostname !== "localhost" && window.location.hostname !== "127.0.0.1") {
      setUserIp(window.location.hostname);
    } else {
      setUserIp("127.0.0.1");
    }
    setLoadingIp(false);
  };

  useEffect(() => {
    fetchUserIp();
  }, []);
  const [isAboutModalOpen, setIsAboutModalOpen] = useState<boolean>(false);
  const [isUserGuideModalOpen, setIsUserGuideModalOpen] = useState<boolean>(false);
  const [isReleaseNotesModalOpen, setIsReleaseNotesModalOpen] = useState<boolean>(false);
  const [editNodeOsIp, setEditNodeOsIp] = useState<string>("");
  const [editNodeOsUsername, setEditNodeOsUsername] = useState<string>("root");
  const [editNodeOsPassword, setEditNodeOsPassword] = useState<string>("root");
  const [editNodeOsSshPort, setEditNodeOsSshPort] = useState<number>(22);
  const [editNodeFormError, setEditNodeFormError] = useState<string | null>(null);

  // Server Statuses tracking state
  const [serverStatuses, setServerStatuses] = useState<
    Record<string, {
      status: "OK" | "Warning" | "Critical" | "Offline" | "Loading";
      model?: string;
      manufacturer?: string;
      serialNumber?: string;
      powerState?: string;
      biosVersion?: string;
      health?: string;
      temperature?: number;
      powerConsumedWatts?: number;
      uptimeSeconds?: number;
      thermalEndpoint?: string;
      powerEndpoint?: string;
      temperatureSensors?: any[];
      powerControls?: any[];
      powerSupplies?: any[];
      voltages?: any[];
      powerSensors?: any[];
      lastTelemetryUpdated?: string;
    }>
  >({});

  // Alert & Log Tracking State
  const [alerts, setAlerts] = useState<HardwareLog[]>([]);
  const [isScanning, setIsScanning] = useState<boolean>(false);
  const [lastScanTime, setLastScanTime] = useState<string>("");
  const [showErrorAlertsModal, setShowErrorAlertsModal] = useState<boolean>(false);
  const [alertSeverityFilter, setAlertSeverityFilter] = useState<"ALL" | "Critical" | "Warning" | "OK">("ALL");
  const [alertSearch, setAlertSearch] = useState<string>("");
  const [refreshKey, setRefreshKey] = useState<number>(0);

  // Search filter
  const [searchQuery, setSearchQuery] = useState<string>("");

  useEffect(() => {
    if (!showAddNodeModal) {
      setNodeFormError(null);
    }
  }, [showAddNodeModal]);

  useEffect(() => {
    if (!showEditNodeModal) {
      setEditNodeFormError(null);
    }
  }, [showEditNodeModal]);

  const defaultServers = defaultServersList;

  // Fetch servers from environment & local fleet silently in background
  const hasLoadedServersRef = React.useRef(false);
  const fetchServers = async () => {
    if (!hasLoadedServersRef.current) setLoading(true);
    setError(null);
    try {
      let envServers: ServerProfile[] = [];
      let fleetServers: any[] = [];

      try {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 1500);
        const [envRes, fleetRes] = await Promise.allSettled([
          fetch("/api/local/env-servers", { signal: controller.signal }),
          fetch("/api/local/fleet", { signal: controller.signal })
        ]);
        clearTimeout(timeoutId);

        if (envRes.status === "fulfilled" && envRes.value.ok) {
          const content = await envRes.value.json().catch(() => []);
          if (Array.isArray(content) && content.length > 0) {
            envServers = content;
          }
        }
        if (fleetRes.status === "fulfilled" && fleetRes.value.ok) {
          const content = await fleetRes.value.json().catch(() => []);
          if (Array.isArray(content)) {
            fleetServers = content;
          }
        }
      } catch (err) {
        console.warn("Error fetching server lists:", err);
      }

      const savedFleet = (() => {
        try {
          const s = localStorage.getItem("tyrone_fleet");
          return s ? JSON.parse(s) : [];
        } catch { return []; }
      })();

      if (savedFleet.length > 0) {
        const seenKeys = new Set<string>();
        const mergedFleet: any[] = [];

        savedFleet.forEach((item: any) => {
          const k1 = String(item.id || "").toLowerCase();
          const k2 = String(item.bmcIp || item.ip || "").toLowerCase();
          if (k1) seenKeys.add(k1);
          if (k2) seenKeys.add(k2);
          mergedFleet.push(item);
        });

        fleetServers.forEach((item: any) => {
          const k1 = String(item.id || "").toLowerCase();
          const k2 = String(item.bmcIp || item.ip || "").toLowerCase();
          if ((!k1 || !seenKeys.has(k1)) && (!k2 || !seenKeys.has(k2))) {
            if (k1) seenKeys.add(k1);
            if (k2) seenKeys.add(k2);
            mergedFleet.push(item);
          }
        });

        fleetServers = mergedFleet;
      }

      const mappedFleet: ServerProfile[] = fleetServers.map((item: any) => {
        let cleanIp = item.bmcIp || item.ip || "";
        if (!cleanIp && item.url) {
          try {
            const cleanUrl = item.url.startsWith("http") ? item.url : `https://${item.url}`;
            cleanIp = new URL(cleanUrl).hostname;
          } catch (_) {
            cleanIp = item.url || "";
          }
        }
        return {
          ...item,
          id: item.id || `fleet-${cleanIp}`,
          name: item.name || `Server (${cleanIp})`,
          bmcIp: cleanIp,
          bmcUsername: item.bmcUsername || item.username || "admin",
          bmcPassword: item.bmcPassword || item.password || "",
          osIp: item.osIp !== undefined ? item.osIp : cleanIp,
          osUsername: item.osUsername !== undefined ? item.osUsername : "root",
          osPassword: item.osPassword !== undefined ? item.osPassword : "",
          osSshPort: item.osSshPort ? parseInt(item.osSshPort) || 22 : 22,
          weight: item.weight || item.weightKg || "22.8 kg",
          weightKg: item.weightKg || item.weight || "22.8 kg",
          size: item.size || item.sizeU || "2U",
          sizeU: item.sizeU || item.size || "2U",
          deratedPowerW: item.deratedPowerW || item.powerW || 750,
          powerW: item.powerW || item.deratedPowerW || 750,
          isCustom: true,
          rack: item.rack || "",
          vendor: item.vendor || item.category || "SM",
          category: item.category || item.vendor || "SM",
          model: item.model,
          serialNumber: item.serialNumber || item.serial,
          chassisUri: item.chassisUri,
          specs: item.specs,
          bmcFw: item.bmcFw || item.bmcVersion || item.bmc,
          bmcVersion: item.bmcVersion || item.bmcFw || item.bmc,
          biosVersion: item.biosVersion || item.bios,
          cpuCount: item.cpuCount || item.specs?.cpu,
          totalMemory: item.totalMemory || item.specs?.memory,
        };
      });

      const deletedKeys = (() => {
        try {
          const raw = localStorage.getItem("tyrone_deleted_keys");
          return raw ? new Set<string>(JSON.parse(raw)) : new Set<string>();
        } catch { return new Set<string>(); }
      })();

      const isServerDeleted = (s: any) => {
        const k1 = String(s.id || "").toLowerCase().trim();
        const rawIp = String(s.bmcIp || s.ip || "").toLowerCase().trim();
        const cleanIp = rawIp.replace(/^https?:\/\//, '').replace(/:.*$/, '').trim();
        const k3 = String(s.name || "").toLowerCase().trim();
        if (k1 && deletedKeys.has(k1)) return true;
        if (rawIp && deletedKeys.has(rawIp)) return true;
        if (cleanIp && deletedKeys.has(cleanIp)) return true;
        if (k3 && deletedKeys.has(k3)) return true;
        for (const dk of deletedKeys) {
          if (!dk) continue;
          if (cleanIp && (dk === cleanIp || dk.includes(cleanIp) || cleanIp.includes(dk))) return true;
          if (k1 && (dk === k1 || k1.replace(/^(srv-|fleet-|server-)/, '') === dk)) return true;
        }
        return false;
      };

      // If backend returned servers that are recorded as deleted, actively purge them from backend DB
      const phantomDeleted = [...envServers, ...fleetServers].filter(s => isServerDeleted(s));
      if (phantomDeleted.length > 0) {
        phantomDeleted.forEach(s => {
          if (s.id) {
            fetch(`/api/servers/${encodeURIComponent(s.id)}`, { method: "DELETE" }).catch(() => null);
            fetch(`/api/local/fleet/${encodeURIComponent(s.id)}`, { method: "DELETE" }).catch(() => null);
          }
          const cleanIp = (s.bmcIp || s.ip || "").replace(/^https?:\/\//, '').replace(/:.*$/, '').trim();
          if (cleanIp && cleanIp !== s.id) {
            fetch(`/api/servers/${encodeURIComponent(cleanIp)}`, { method: "DELETE" }).catch(() => null);
            fetch(`/api/local/fleet/${encodeURIComponent(cleanIp)}`, { method: "DELETE" }).catch(() => null);
          }
        });
      }

      const merged: ServerProfile[] = [];
      envServers.forEach(env => {
        if (!isServerDeleted(env) && env.bmcIp && env.bmcIp.toLowerCase() !== "demo" && env.bmcIp.toLowerCase() !== "demo-server.local" && env.bmcIp !== "DEMO_MODE") {
          const customOverride = mappedFleet.find(f => f.id === env.id || f.bmcIp === env.bmcIp);
          if (customOverride && !isServerDeleted(customOverride)) {
            merged.push({
              ...env,
              ...customOverride,
              isCustom: true
            });
          } else if (!customOverride) {
            merged.push(env);
          }
        }
      });
      mappedFleet.forEach(f => {
        if (!isServerDeleted(f) && !f.id.startsWith("srv-env-") && f.bmcIp && f.bmcIp.toLowerCase() !== "demo" && f.bmcIp.toLowerCase() !== "demo-server.local" && f.bmcIp !== "DEMO_MODE") {
          if (!merged.some(m => m.id === f.id || m.bmcIp === f.bmcIp)) {
            merged.push(f);
          }
        }
      });

      const finalServers = merged;
      setServers(prev => {
        if (
          prev.length === finalServers.length &&
          prev.every((s, i) => s.id === finalServers[i].id && s.bmcIp === finalServers[i].bmcIp && s.name === finalServers[i].name)
        ) {
          return prev;
        }
        return finalServers;
      });

      setServerStatuses(prev => {
        if (Object.keys(prev).length > 0) return prev;
        const statuses: Record<string, any> = {};
        finalServers.forEach(s => {
          statuses[s.id] = { status: "OK", model: s.model || "Tyrone Server", manufacturer: s.vendor || "Tyrone", temperature: 0, powerConsumedWatts: 0 };
        });
        return statuses;
      });

      if (finalServers.length > 0) {
        setActiveServerId(prev => {
          if (prev && finalServers.some((s: ServerProfile) => s.id === prev)) return prev;
          const savedActive = localStorage.getItem("tyrone_active_server_id");
          const found = finalServers.find((s: ServerProfile) => s.id === savedActive);
          return found ? found.id : finalServers[0].id;
        });
      }
    } catch (err: any) {
      console.error("Error fetching servers:", err);
      setServers(defaultServers);
      const statuses: Record<string, any> = {};
      defaultServers.forEach(s => {
        statuses[s.id] = { status: "OK", model: s.model || "Tyrone Server", manufacturer: s.vendor || "Tyrone", temperature: 0, powerConsumedWatts: 0 };
      });
      setServerStatuses(statuses);
      setActiveServerId(defaultServers[0].id);
    } finally {
      hasLoadedServersRef.current = true;
      setLoading(false);
    }
  };
  const fetchServersRef = React.useRef(fetchServers);
  fetchServersRef.current = fetchServers;

  const fetchAlerts = async (limit = 100, liveScan = false) => {
    try {
      const endpoint = liveScan ? `/api/alerts/scan?limit=${limit}` : `/api/local/logs?limit=${limit}`;
      const response = await fetch(endpoint, liveScan ? { method: "POST" } : undefined);
      if (response.ok) {
        const contentType = response.headers.get("content-type");
        if (contentType && contentType.includes("application/json")) {
          const payload = await response.json();
          const data: HardwareLog[] = Array.isArray(payload) ? payload : (Array.isArray(payload?.alerts) ? payload.alerts : []);
          const unique = data.filter((item: HardwareLog, index: number, self: HardwareLog[]) =>
            self.findIndex((t) => t.message === item.message && t.server === item.server && t.timestamp === item.timestamp) === index
          );
          setAlerts(unique.slice(0, limit));
        }
      }
    } catch (err) {
      console.error("Error pulling hardware event logs:", err);
    }
  };

  const runHardwareScan = async (showLoadingFeedback = false) => {
    if (isScanning || servers.length === 0) return;
    setIsScanning(true);
    try {
      const updatedStatuses: Record<string, any> = { ...serverStatuses };

      await Promise.all(
        servers.map(async (server) => {
          if (!server.bmcIp || server.id.includes("placeholder") || server.bmcIp.includes("192.168.10.12")) {
            updatedStatuses[server.id] = {
              ...(updatedStatuses[server.id] || {}),
              status: "Offline",
              powerState: "Off",
              health: "Offline"
            };
            return;
          }
          try {
            const service = new RedfishService({
              url: server.bmcIp.startsWith("http") ? server.bmcIp : `https://${server.bmcIp}`,
              username: server.bmcUsername || "",
              password: server.bmcPassword || "",
              category: server.category || "SM"
            });
            const sysUri = await service.resolveSystemId();
            const sys = await service.getSystemDetails(sysUri).catch(() => null);
            const chassisUri = await service.resolveChassisId();
            const thermal = await service.getThermal(chassisUri).catch(() => null);
            const power = await service.getPowerTelemetry(chassisUri).catch(() => null);
            const mgrUri = await service.resolveManagerId().catch(() => "/redfish/v1/Managers/1");
            const mgr = await service.proxyRequest(mgrUri).catch(() => null);

            let realUptimeSeconds = 0;
            if (mgr?.DateTime && mgr?.LastResetTime) {
              try {
                const dt = new Date(mgr.DateTime).getTime();
                const lr = new Date(mgr.LastResetTime).getTime();
                if (!isNaN(dt) && !isNaN(lr) && dt >= lr) {
                  realUptimeSeconds = Math.floor((dt - lr) / 1000);
                }
              } catch (_) { }
            }

            const powerSummary = extractPowerTelemetrySummary(power);
            const powerW = powerSummary.powerWatts;

            const validTemps = Array.isArray(thermal?.Temperatures)
              ? thermal.Temperatures.filter((t: any) => {
                  const st = String(t?.Status?.State || "Enabled");
                  const val = Number(t?.ReadingCelsius);
                  return st !== "Absent" && st !== "Disabled" && Number.isFinite(val) && val > 0;
                })
              : [];
            const maxTemp = validTemps.length > 0
              ? Math.max(...validTemps.map((t: any) => Number(t.ReadingCelsius)))
              : 0;

            const thermalEndpoint = thermal?.__endpoint || thermal?.["@odata.id"] || `${chassisUri.replace(/\/$/, "")}/Thermal`;
            const powerEndpoint = power?.__endpoint || power?.["@odata.id"] || `${chassisUri.replace(/\/$/, "")}/Power`;

            if (sys || thermal || power || mgr) {
              updatedStatuses[server.id] = {
                status: sys?.Status?.Health || "OK",
                model: sys?.Model || server.model || "N/A",
                manufacturer: sys?.Manufacturer || "N/A",
                serialNumber: sys?.SerialNumber || server.serialNumber || "N/A",
                powerState: sys?.PowerState || "On",
                biosVersion: sys?.BiosVersion || "N/A",
                health: sys?.Status?.Health || "OK",
                powerConsumedWatts: powerW,
                temperature: maxTemp,
                uptimeSeconds: realUptimeSeconds > 0 ? realUptimeSeconds : (updatedStatuses[server.id]?.uptimeSeconds || 0),
                thermalEndpoint,
                powerEndpoint,
                temperatureSensors: validTemps,
                powerControls: powerSummary.powerControls,
                powerSupplies: powerSummary.powerSupplies,
                voltages: powerSummary.voltages,
                powerSensors: powerSummary.powerSensors,
                lastTelemetryUpdated: new Date().toLocaleTimeString()
              };
            } else {
              updatedStatuses[server.id] = {
                ...(updatedStatuses[server.id] || {}),
                status: "Offline",
                powerState: "Off",
                health: "Offline"
              };
            }
          } catch (e) {
            console.warn(`Direct Redfish scan error for ${server.name} (${server.bmcIp}):`, e);
            updatedStatuses[server.id] = {
              ...(updatedStatuses[server.id] || {}),
              status: "Offline",
              powerState: "Off",
              health: "Offline"
            };
          }
        })
      );

      setServerStatuses(prev => {
        const isSame = Object.keys(prev).length === Object.keys(updatedStatuses).length &&
          Object.entries(updatedStatuses).every(([k, v]) => {
            const p = prev[k];
            return p &&
              p.status === v.status &&
              p.powerState === v.powerState &&
              p.powerConsumedWatts === v.powerConsumedWatts &&
              p.powerEndpoint === v.powerEndpoint &&
              p.temperature === v.temperature &&
              (p.temperatureSensors?.length || 0) === (v.temperatureSensors?.length || 0) &&
              (p.powerSupplies?.length || 0) === (v.powerSupplies?.length || 0) &&
              (p.voltages?.length || 0) === (v.voltages?.length || 0);
          });
        return isSame ? prev : updatedStatuses;
      });
    } catch (err) {
      console.error("Centralized Digital Twin scan execution exception:", err);
    } finally {
      setIsScanning(false);
      setLastScanTime(new Date().toLocaleTimeString());
      fetchAlerts(100, showLoadingFeedback);
    }
  };

  const clearAlertHistory = async () => {
    if (!window.confirm("Are you sure you want to clear the local hardware event logfile?")) {
      return;
    }
    try {
      const response = await fetch("/api/local/clear-logs", { method: "POST" });
      if (response.ok) {
        setAlerts([]);
        fetchAlerts();
      }
    } catch (err) {
      console.error("Failed to empty logs archive:", err);
    }
  };

  useEffect(() => {
    fetchServersRef.current();

    let fleetUpdateTimeout: ReturnType<typeof setTimeout> | null = null;
    const handleFleetUpdate = () => {
      if (fleetUpdateTimeout) return;
      fleetUpdateTimeout = setTimeout(() => {
        fleetUpdateTimeout = null;
        fetchServersRef.current();
      }, 1000);
    };
    window.addEventListener("fleet-updated", handleFleetUpdate);

    const handleTabChange = (e: any) => {
      if (e.detail) setActiveTab(e.detail);
    };
    window.addEventListener("change-tab", handleTabChange);

    const handleHashChange = () => {
      if (typeof window !== "undefined") {
        setActiveTabState(normalizeTabId(window.location.hash));
      }
    };
    window.addEventListener("hashchange", handleHashChange);

    const handleHardwareEvent = (e: any) => {
      const raw = e.detail;
      if (!raw || raw.rawType === "INVENTORY_UPDATED" || raw.type === "INVENTORY_UPDATED" || !raw.message) {
        return;
      }
      const newLog: HardwareLog = {
        id: raw.id || `evt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        type: raw.eventType || (raw.type !== "REDFISH_EVENT" ? raw.type : "System") || "System",
        message: raw.message,
        severity: raw.severity === "Critical" ? "Critical" : (raw.severity === "Warning" ? "Warning" : "OK"),
        timestamp: String(raw.timestamp || new Date().toISOString().replace("T", " ").slice(0, 19)),
        server: raw.server || raw.ip || raw.serverId || "Unknown"
      };
      setAlerts((prev) => {
        const exists = prev.some((item) =>
          item.message === newLog.message &&
          item.server === newLog.server &&
          item.timestamp === newLog.timestamp
        );
        if (exists) return prev;
        return [newLog, ...prev].slice(0, 100);
      });
    };
    window.addEventListener("hardware-event", handleHardwareEvent);

    // Connect to Python backend WebSocket stream (ws://127.0.0.1:8000/ws/events)
    telemetryWsService.connect();

    return () => {
      if (fleetUpdateTimeout) clearTimeout(fleetUpdateTimeout);
      telemetryWsService.disconnect();
      window.removeEventListener("fleet-updated", handleFleetUpdate);
      window.removeEventListener("change-tab", handleTabChange);
      window.removeEventListener("hashchange", handleHashChange);
      window.removeEventListener("hardware-event", handleHardwareEvent);
    };
  }, []);

  useEffect(() => {
    if (servers.length > 0) {
      fetchAlerts();
      runHardwareScan(false);

      const intervalId = setInterval(() => {
        runHardwareScan(false);
      }, 30000);

      return () => clearInterval(intervalId);
    }
  }, [servers.length]);

  useEffect(() => {
    if (activeServerId) {
      localStorage.setItem("tyrone_active_server_id", activeServerId);
    }
  }, [activeServerId]);

  const handleSelectServer = React.useCallback((id: string) => {
    setActiveServerId(id);
    setActiveTab("hierarchy");
  }, []);

  const handleAddNodeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!nodeName.trim() || !nodeBmcIp.trim()) {
      alert("Name and BMC IP are required fields.");
      return;
    }

    setIsSubmittingNode(true);
    setNodeFormError(null);
    try {
      await validateBmc(nodeBmcIp, nodeBmcUsername, nodeBmcPassword);

      const newNode = {
        id: `fleet-${Date.now()}-${nodeBmcIp.replace(/[^a-zA-Z0-9]/g, "-")}`,
        name: nodeName.trim(),
        bmcIp: nodeBmcIp.trim(),
        bmcUsername: nodeBmcUsername.trim() || "admin",
        bmcPassword: nodeBmcPassword.trim(),
        osIp: nodeOsIp.trim(),
        osUsername: nodeOsIp.trim() ? nodeOsUsername.trim() : "",
        osPassword: nodeOsIp.trim() ? nodeOsPassword.trim() : "",
        osSshPort: nodeOsIp.trim() ? nodeOsSshPort || 22 : 22,
        isCustom: true,
        rack: ""
      };

      let fleet: any[] = [];
      try {
        const res = await fetch("/api/local/fleet");
        if (res.ok) {
          const content = await res.json();
          if (Array.isArray(content)) {
            fleet = content;
          }
        }
      } catch (_) { }

      if (fleet.length === 0) {
        const saved = localStorage.getItem("tyrone_fleet");
        if (saved) {
          try { fleet = JSON.parse(saved); } catch (_) { }
        }
      }

      setServers(prev => [...prev.filter(s => s.id !== newNode.id), newNode]);
      setActiveServerId(newNode.id);

      window.dispatchEvent(new CustomEvent("fleet-updated", { detail: { newDevice: newNode } }));
      window.dispatchEvent(new CustomEvent("hierarchy-updated"));

      setNodeName("");
      setNodeBmcIp("");
      setNodeBmcUsername("admin");
      setNodeBmcPassword("netweb@123");
      setNodeOsIp("");
      setNodeOsUsername("root");
      setNodeOsPassword("root");
      setNodeOsSshPort(22);

      setShowAddNodeModal(false);
      
      // Request background refresh of the specific new node from the backend immediately without reloading the UI
      fetch(`/api/inventory?id=${newNode.id}`).catch(() => null);

      fetchServers();
    } catch (err: any) {
      console.error("Error saving new node:", err);
      if (err.message === "Incorrect credentials") {
        setNodeFormError("Incorrect credentials");
      } else {
        setNodeFormError(err.message || "An error occurred while creating node.");
      }
    } finally {
      setIsSubmittingNode(false);
    }
  };

  const handleStartEditNode = (server: ServerProfile, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    setEditNodeId(server.id);
    setEditNodeName(server.name);
    setEditNodeBmcIp(server.bmcIp);
    setEditNodeBmcUsername(server.bmcUsername || "admin");
    setEditNodeBmcPassword(server.bmcPassword || "");
    setEditNodeOsIp(server.osIp || "");
    setEditNodeOsUsername(server.osUsername || "");
    setEditNodeOsPassword(server.osPassword || "");
    setEditNodeOsSshPort(server.osSshPort || 22);
    setEditNodeWeight(server.weight || "22.8 kg");
    setEditNodeSize(server.size || "2U");
    setEditNodeDeratedPowerW(String(server.deratedPowerW || "750"));
    setEditNodeRack(server.rack || "Rack 1");
    setShowEditNodeModal(true);
  };

  const handleEditNodeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editNodeName.trim() || !editNodeBmcIp.trim()) {
      alert("Name and BMC IP are required fields.");
      return;
    }

    setIsSubmittingNode(true);
    setEditNodeFormError(null);
    try {
      if (!isReadOnlyUser) {
        await validateBmcCredentials(editNodeBmcIp, editNodeBmcUsername, editNodeBmcPassword);
      }

      let fleet: any[] = [];
      try {
        const res = await fetch("/api/local/fleet");
        if (res.ok) {
          const content = await res.json();
          if (Array.isArray(content)) {
            fleet = content;
          }
        }
      } catch (_) { }

      if (fleet.length === 0) {
        const saved = localStorage.getItem("tyrone_fleet");
        if (saved) {
          try { fleet = JSON.parse(saved); } catch (_) { }
        }
      }

      const existingNode = servers.find(s => s.id === editNodeId) || fleet.find((item: any) => item.id === editNodeId);
      const editedNode: ServerProfile = isReadOnlyUser && existingNode
        ? {
            ...existingNode,
            id: editNodeId,
            name: editNodeName.trim()
          }
        : {
            id: editNodeId,
            name: editNodeName.trim(),
            bmcIp: editNodeBmcIp.trim(),
            bmcUsername: editNodeBmcUsername.trim() || "admin",
            bmcPassword: editNodeBmcPassword.trim(),
            osIp: editNodeOsIp.trim(),
            osUsername: editNodeOsIp.trim() ? editNodeOsUsername.trim() : "",
            osPassword: editNodeOsIp.trim() ? editNodeOsPassword.trim() : "",
            osSshPort: editNodeOsIp.trim() ? editNodeOsSshPort || 22 : 22,
            weight: editNodeWeight.trim() || "22.8 kg",
            weightKg: editNodeWeight.trim() || "22.8 kg",
            size: editNodeSize.trim() || "2U",
            sizeU: editNodeSize.trim() || "2U",
            deratedPowerW: editNodeDeratedPowerW.trim() || "750",
            powerW: editNodeDeratedPowerW.trim() || "750",
            rack: editNodeRack || "Rack 1",
            isCustom: true
          };

      const exists = fleet.some((item: any) => item.id === editNodeId);
      let updated;
      if (exists) {
        updated = fleet.map((item: any) => item.id === editNodeId ? editedNode : item);
      } else {
        updated = [...fleet, editedNode];
      }

      localStorage.setItem("tyrone_fleet", JSON.stringify(updated));

      try {
        const savedRacks = localStorage.getItem("tyrone_server_racks");
        const racksObj = savedRacks ? JSON.parse(savedRacks) : {};
        racksObj[editedNode.id] = editNodeRack || "Rack 1";
        localStorage.setItem("tyrone_server_racks", JSON.stringify(racksObj));
      } catch (_) { }

      await fetch("/api/local/fleet", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(updated)
      });

      setServers(prev => prev.map(s => s.id === editNodeId ? editedNode : s));
      window.dispatchEvent(new CustomEvent("fleet-updated", { detail: { updatedDevice: editedNode } }));
      window.dispatchEvent(new CustomEvent("hierarchy-updated"));

      setShowEditNodeModal(false);
      fetchServers();
    } catch (err: any) {
      console.error("Error saving edited node:", err);
      setEditNodeFormError(err.message || "Authentication Failed: Incorrect BMC Username or Password.");
    } finally {
      setIsSubmittingNode(false);
    }
  };

  const handleDeleteNode = async (id: string, name?: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    if (isReadOnlyUser) return;
    const target = servers.find(s => s.id === id || s.bmcIp === id);

    // 1. Add to tyrone_deleted_keys with all aliases
    try {
      const raw = localStorage.getItem("tyrone_deleted_keys");
      const delSet = raw ? new Set<string>(JSON.parse(raw)) : new Set<string>();
      const addKey = (k?: string) => {
        if (!k) return;
        const str = String(k).trim().toLowerCase();
        if (str) {
          delSet.add(str);
          const clean = str.replace(/^https?:\/\//, '').replace(/:.*$/, '').replace(/^(srv-|fleet-|server-)/, '').trim();
          if (clean) {
            delSet.add(clean);
            delSet.add(`srv-${clean}`);
            delSet.add(`fleet-${clean}`);
            delSet.add(`server-${clean}`);
          }
        }
      };
      addKey(id);
      addKey(target?.bmcIp);
      addKey(target?.name);
      addKey(name);
      localStorage.setItem("tyrone_deleted_keys", JSON.stringify(Array.from(delSet)));
    } catch (_) { }

    // 2. Update tyrone_fleet
    try {
      let fleet: any[] = [];
      const saved = localStorage.getItem("tyrone_fleet");
      if (saved) {
        try { fleet = JSON.parse(saved); } catch (_) { }
      }
      const cleanTargetIp = (target?.bmcIp || (id.includes(".") ? id : "")).replace(/^https?:\/\//, '').replace(/:.*$/, '').trim().toLowerCase();
      const updated = fleet.filter((item: any) => {
        const fId = String(item.id || "").toLowerCase();
        const fIp = String(item.bmcIp || item.ip || "").replace(/^https?:\/\//, '').replace(/:.*$/, '').trim().toLowerCase();
        const fName = String(item.name || "").toLowerCase();
        if (id && fId === id.toLowerCase()) return false;
        if (cleanTargetIp && (fIp === cleanTargetIp || fId.includes(cleanTargetIp))) return false;
        if (target?.name && fName === target.name.toLowerCase()) return false;
        return true;
      });

      localStorage.setItem("tyrone_fleet", JSON.stringify(updated));
      if (id) {
        await fetch(`/api/local/fleet/${encodeURIComponent(id)}`, { method: "DELETE" }).catch(() => null);
        await fetch(`/api/servers/${encodeURIComponent(id)}`, { method: "DELETE" }).catch(() => null);
      }
      if (cleanTargetIp && cleanTargetIp !== id.toLowerCase()) {
        await fetch(`/api/local/fleet/${encodeURIComponent(cleanTargetIp)}`, { method: "DELETE" }).catch(() => null);
        await fetch(`/api/servers/${encodeURIComponent(cleanTargetIp)}`, { method: "DELETE" }).catch(() => null);
      }
      await fetch("/api/local/fleet", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(updated)
      }).catch(() => null);
    } catch (err) {
      console.error("Error deleting node:", err);
    }

    // 3. Update serverRacks
    try {
      const savedRacks = localStorage.getItem("tyrone_server_racks");
      if (savedRacks) {
        const sRacks = JSON.parse(savedRacks);
        delete sRacks[id];
        if (target?.bmcIp) delete sRacks[target.bmcIp];
        localStorage.setItem("tyrone_server_racks", JSON.stringify(sRacks));
      }
    } catch (_) { }

    // 4. Invalidate frontend cache store
    delete GLOBAL_INVENTORY_CACHE_STORE[id];

    setServers(prev => prev.filter(s => s.id !== id && (!target?.bmcIp || s.bmcIp !== target.bmcIp)));
    window.dispatchEvent(new CustomEvent("fleet-updated"));
    window.dispatchEvent(new CustomEvent("hierarchy-updated"));
    fetchServers();
  };

  const handleDeleteNodes = async (ids: string[]) => {
    if (isReadOnlyUser || ids.length === 0) return;
    const targets = servers.filter(s => ids.includes(s.id));
    const idSet = new Set(ids);

    // 1. Add to tyrone_deleted_keys with all aliases
    try {
      const raw = localStorage.getItem("tyrone_deleted_keys");
      const delSet = raw ? new Set<string>(JSON.parse(raw)) : new Set<string>();
      const addKey = (k?: string) => {
        if (!k) return;
        const str = String(k).trim().toLowerCase();
        if (str) {
          delSet.add(str);
          const clean = str.replace(/^https?:\/\//, '').replace(/:.*$/, '').replace(/^(srv-|fleet-|server-)/, '').trim();
          if (clean) {
            delSet.add(clean);
            delSet.add(`srv-${clean}`);
            delSet.add(`fleet-${clean}`);
            delSet.add(`server-${clean}`);
          }
        }
      };
      targets.forEach(s => {
        addKey(s.id);
        addKey(s.bmcIp);
        addKey(s.name);
      });
      ids.forEach(id => addKey(id));
      localStorage.setItem("tyrone_deleted_keys", JSON.stringify(Array.from(delSet)));
    } catch (_) { }

    // 2. Update tyrone_fleet
    try {
      let fleet: any[] = [];
      const saved = localStorage.getItem("tyrone_fleet");
      if (saved) {
        try { fleet = JSON.parse(saved); } catch (_) { }
      }
      const bmcIpSet = new Set(targets.map(s => String(s.bmcIp || "").toLowerCase().replace(/^https?:\/\//, '').replace(/:.*$/, '').trim()));
      const nameSet = new Set(targets.map(s => String(s.name || "").toLowerCase()));
      const updated = fleet.filter((item: any) => {
        const cleanIp = String(item.bmcIp || item.ip || "").toLowerCase().replace(/^https?:\/\//, '').replace(/:.*$/, '').trim();
        return !idSet.has(item.id) &&
          !bmcIpSet.has(cleanIp) &&
          !nameSet.has(String(item.name || "").toLowerCase());
      });

      localStorage.setItem("tyrone_fleet", JSON.stringify(updated));
      for (const id of ids) {
        await fetch(`/api/local/fleet/${encodeURIComponent(id)}`, { method: "DELETE" }).catch(() => null);
        await fetch(`/api/servers/${encodeURIComponent(id)}`, { method: "DELETE" }).catch(() => null);
      }
      for (const t of targets) {
        if (t.bmcIp) {
          const cleanIp = t.bmcIp.replace(/^https?:\/\//, '').replace(/:.*$/, '').trim();
          await fetch(`/api/local/fleet/${encodeURIComponent(cleanIp)}`, { method: "DELETE" }).catch(() => null);
          await fetch(`/api/servers/${encodeURIComponent(cleanIp)}`, { method: "DELETE" }).catch(() => null);
        }
      }
      await fetch("/api/local/fleet", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(updated)
      }).catch(() => null);
    } catch (err) {
      console.error("Error deleting nodes:", err);
    }

    // 3. Update serverRacks
    try {
      const savedRacks = localStorage.getItem("tyrone_server_racks");
      if (savedRacks) {
        const sRacks = JSON.parse(savedRacks);
        ids.forEach(id => delete sRacks[id]);
        targets.forEach(t => { if (t.bmcIp) delete sRacks[t.bmcIp]; });
        localStorage.setItem("tyrone_server_racks", JSON.stringify(sRacks));
      }
    } catch (_) { }

    // 4. Invalidate frontend cache store
    ids.forEach(id => delete GLOBAL_INVENTORY_CACHE_STORE[id]);

    setServers(prev => prev.filter(s => !idSet.has(s.id)));
    window.dispatchEvent(new CustomEvent("fleet-updated"));
    window.dispatchEvent(new CustomEvent("hierarchy-updated"));
  };

  const activeServer = servers.find(s => s.id === activeServerId) || servers[0] || null;
  const service = activeServer ? new RedfishService({
    url: activeServer.bmcIp,
    username: activeServer.bmcUsername,
    password: activeServer.bmcPassword || ""
  }) : null;

  const handleUpdateActiveServerCredentials = async (username: string, password?: string) => {
    if (!activeServer) return;

    setServers(prev => prev.map(s => {
      if (s.id === activeServer.id) {
        return {
          ...s,
          bmcUsername: username,
          bmcPassword: password !== undefined ? password : s.bmcPassword
        };
      }
      return s;
    }));

    try {
      let fleet: any[] = [];
      try {
        const res = await fetch("/api/local/fleet");
        if (res.ok) {
          const content = await res.json();
          if (Array.isArray(content)) {
            fleet = content;
          }
        }
      } catch (_) { }

      if (fleet.length === 0) {
        const saved = localStorage.getItem("tyrone_fleet");
        if (saved) {
          try { fleet = JSON.parse(saved); } catch (_) { }
        }
      }

      let foundMatching = false;
      const updatedFleet = fleet.map((item: any) => {
        if (item.id === activeServer.id || item.ip === activeServer.bmcIp) {
          foundMatching = true;
          return {
            ...item,
            username: username,
            password: password !== undefined ? password : item.password
          };
        }
        return item;
      });

      if (foundMatching) {
        localStorage.setItem("tyrone_fleet", JSON.stringify(updatedFleet));
        await fetch("/api/local/fleet", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(updatedFleet)
        });
      }
    } catch (e) {
      console.error("Error persisting updated credentials:", e);
    }
  };

  const handleLoginSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const user = loginUsername.trim();
    const pass = loginPassword;

    if (!user || !pass) {
      setLoginError("Username and password are required.");
      return;
    }

    // Authenticate credentials against persistent user accounts in localStorage (strictly case-sensitive)
    const savedUsersJson = localStorage.getItem("tyrone_console_users");
    let consoleUsers: Array<{ username: string; password?: string }> = [];
    if (savedUsersJson) {
      try {
        const parsed = JSON.parse(savedUsersJson);
        if (Array.isArray(parsed)) consoleUsers = parsed;
      } catch (_) { }
    }

    const matchedUser = consoleUsers.find(
      u => u.username === user
    );

    let isAuthenticated = false;
    if (matchedUser) {
      const storedPass = matchedUser.password ?? "admin";
      isAuthenticated = pass === storedPass;
    } else if (consoleUsers.length === 0) {
      // Fallback for fresh initial login before Settings initializes tyrone_console_users
      isAuthenticated = user === "admin" && pass === "admin";
    }

    if (isAuthenticated) {
      setLoginError(null);
      setLoginUsername(user);
      setActiveAccountType(resolveAccountTypeForUsername(user));
      try {
        localStorage.setItem("tyrone_authenticated", "true");
        localStorage.setItem("tyrone_user", user);
      } catch (_) { }
      setIsLoggedIn(true);
    } else {
      setLoginError("Authentication failed: Invalid username or password.");
    }
  };

  const handleLogout = () => {
    try {
      localStorage.removeItem("tyrone_authenticated");
    } catch (_) { }
    setIsLoggedIn(false);
  };

  const sidebarTabs = [
    { id: "dashboard", label: "Dashboard", icon: LayoutGrid },
    { id: "hierarchy", label: "Hierarchy", icon: Network },
    { id: "global_inventory", label: "Devices", icon: Smartphone },
    { id: "sustainability", label: "Controller", icon: HardDrive },
    { id: "reliability", label: "Reliability", icon: HeartPulse },
    { id: "deploy", label: "Firmware", icon: Rocket },
    { id: "network_ports", label: "Network Ports", icon: Globe },
    { id: "events", label: "Events", icon: ClipboardCheck },
    { id: "reports", label: "Reports", icon: FileBarChart },
    { id: "settings", label: "Settings", icon: Settings }
  ];

  if (!isLoggedIn) {
    return (
      <div
        className="min-h-screen flex items-center justify-center p-4 font-sans relative bg-cover bg-center bg-no-repeat"
        style={{ backgroundImage: `url('/login-bg.png')` }}
      >
        <div className="relative z-10 bg-slate-950/85 backdrop-blur-xl text-slate-100 rounded-2xl shadow-2xl border border-red-900/40 shadow-red-950/50 max-w-md w-full p-8 space-y-6">
          <div className="text-center flex flex-col items-center justify-center -mt-2">
            <img src="/tyrone-logo.png" alt="Tyrone Logo" className="h-24 max-w-[240px] object-contain mx-auto -mb-1 scale-110 drop-shadow-[0_0_12px_rgba(220,38,38,0.3)]" />
            <p className="text-[11px] text-slate-400 font-semibold uppercase tracking-wider mt-1">Data Center Manager Gateway Login</p>
          </div>

          <form onSubmit={handleLoginSubmit} className="space-y-4 font-sans text-xs">
            {loginError && (
              <div className="p-3 bg-red-950/80 border border-red-800/80 text-red-200 rounded-lg text-xs font-medium">
                {loginError}
              </div>
            )}

            <div className="space-y-1.5">
              <label className="text-[10px] font-bold text-slate-200 uppercase tracking-wider block">Username</label>
              <div className="flex items-center bg-white border border-slate-300 rounded-lg overflow-hidden focus-within:border-red-600 focus-within:ring-2 focus-within:ring-red-600/30">
                <div className="px-3 text-slate-500 bg-slate-100 border-r border-slate-200 py-2.5 flex items-center justify-center shrink-0">
                  <User className="w-4 h-4 text-slate-600" />
                </div>
                <input
                  type="text"
                  value={loginUsername}
                  onChange={(e) => setLoginUsername(e.target.value)}
                  placeholder="Enter Username"
                  className="w-full px-3 py-2.5 bg-white text-xs font-semibold text-slate-900 placeholder-slate-400 focus:outline-none"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="text-[10px] font-bold text-slate-200 uppercase tracking-wider block">Password</label>
              <div className="flex items-center bg-white border border-slate-300 rounded-lg overflow-hidden focus-within:border-red-600 focus-within:ring-2 focus-within:ring-red-600/30 relative">
                <div className="px-3 text-slate-500 bg-slate-100 border-r border-slate-200 py-2.5 flex items-center justify-center shrink-0">
                  <Lock className="w-4 h-4 text-slate-600" />
                </div>
                <input
                  type={showLoginPassword ? "text" : "password"}
                  value={loginPassword}
                  onChange={(e) => setLoginPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full px-3 py-2.5 pr-10 bg-white text-xs font-semibold text-slate-900 placeholder-slate-400 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowLoginPassword(!showLoginPassword)}
                  className="absolute right-3 text-slate-400 hover:text-slate-700 cursor-pointer focus:outline-none"
                  title={showLoginPassword ? "Hide password" : "Show password"}
                >
                  {showLoginPassword ? (
                    <EyeOff className="w-4 h-4" />
                  ) : (
                    <Eye className="w-4 h-4" />
                  )}
                </button>
              </div>
            </div>

            <button
              type="submit"
              className="w-full py-2.5 bg-gradient-to-r from-[#7a0c0c] to-[#991b1b] hover:from-[#8d0e0e] hover:to-[#b91c1c] text-white font-extrabold uppercase text-xs rounded-lg tracking-wider transition-all shadow-lg shadow-red-950/60 cursor-pointer mt-2 border border-red-700/40"
            >
              Sign In to Console
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="h-screen bg-[#dce1e7] text-slate-800 flex flex-col font-sans relative overflow-hidden">
      {/* Top Red Header Bar - Tyrone Data Center Manager Console */}
      <header className="relative bg-[#680505] text-white h-16 md:h-18 px-4 md:px-6 border-b border-[#4d0000] shrink-0 z-50 flex items-center justify-between shadow-md select-none">
        {/* Subtle datacenter rack background overlay */}
        <div
          className="absolute inset-0 bg-cover bg-center opacity-20 mix-blend-overlay pointer-events-none overflow-hidden"
          style={{ backgroundImage: `url('/login-bg.png')` }}
        />

        {/* Left Balanced Branding Group: Collapse Menu Button + Tyrone Logo + Vertical Divider + Core Console Subtitle */}
        <div className="relative z-10 flex items-center gap-3 md:gap-3.5 h-full">
          <button
            onClick={toggleSidebarCollapse}
            className="p-1.5 text-white/90 hover:text-white hover:bg-white/10 rounded-md transition-colors cursor-pointer shrink-0 flex items-center justify-center focus:outline-none"
            title={isSidebarCollapsed ? "Expand sidebar menu" : "Collapse sidebar menu"}
            aria-label="Toggle collapse menu"
          >
            <Menu className="w-5 h-5" />
          </button>
          <img
            src="/tyrone-logo.png"
            alt="Tyrone Logo"
            className="h-11 md:h-12 max-w-[260px] object-contain shrink-0 filter brightness-0 invert"
          />
          <div className="h-6.5 w-px bg-white/40 shrink-0" />
          <span className="text-base md:text-lg font-medium text-slate-100 tracking-wide font-sans leading-none opacity-95">
            Core Console
          </span>
        </div>

        {/* Right Actions Group: Search Box + Alerts Button + User Profile + Logout + Help (Standard Sizing) */}
        <div className="relative z-10 flex items-center gap-4 text-xs md:text-sm font-sans h-full">
          {/* Slim Rounded White Search Box */}
          <div className="relative flex items-center">
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search..."
              className="px-3.5 py-1.5 bg-white text-slate-800 rounded-full text-xs md:text-sm w-44 sm:w-60 border border-slate-200 focus:outline-none focus:ring-2 focus:ring-red-400/50 shadow-inner font-medium placeholder-slate-400 leading-none"
            />
          </div>

          <div className="flex items-center gap-3 text-white text-xs md:text-sm font-normal">
            {/* Error Alert System Quick Header Access Button */}
            <button
              onClick={() => setShowErrorAlertsModal(true)}
              className="px-3 py-1.5 bg-red-950/80 hover:bg-red-900 text-white rounded-md text-xs md:text-sm font-semibold cursor-pointer flex items-center gap-1.5 transition-all border border-red-500/50 shadow-xs leading-none"
              title="Open Error Alert System"
            >
              <Bell className="w-3.5 h-3.5 md:w-4 md:h-4 text-red-300 animate-pulse shrink-0" />
              <span className="leading-none">Alerts ({alerts.length})</span>
            </button>

            <div className="h-4 md:h-5 w-px bg-white/30 shrink-0" />

            {/* User Profile Popover Dropdown */}
            <div className="relative flex items-center">
              <button
                onClick={() => setIsUserPopoverOpen(!isUserPopoverOpen)}
                className="flex items-center gap-1.5 leading-none hover:text-white/80 cursor-pointer focus:outline-none transition-colors"
                title="Click to view profile"
              >
                <User className="w-3.5 h-3.5 md:w-4 md:h-4 text-white/90 shrink-0" />
                <span className="font-semibold text-white leading-none">{loginUsername || "admin"}</span>
                <ChevronDown className={`w-3 h-3 text-white/70 transition-transform shrink-0 ${isUserPopoverOpen ? "rotate-180" : ""}`} />
              </button>

              {isUserPopoverOpen && (
                <>
                  {/* Invisible backdrop to dismiss popover */}
                  <div
                    className="fixed inset-0 z-[55]"
                    onClick={() => setIsUserPopoverOpen(false)}
                  />
                  <div className="absolute right-0 top-full mt-2 w-56 bg-slate-900 text-white rounded-lg shadow-2xl border border-slate-700/80 p-3.5 z-[60] text-xs font-sans animate-fade-in">
                    <div className="flex items-center gap-2.5">
                      <div className="w-8 h-8 rounded-full bg-red-600/30 text-red-400 border border-red-500/40 flex items-center justify-center font-bold text-sm shrink-0">
                        {(loginUsername || "admin")[0].toUpperCase()}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="font-bold text-white truncate text-sm">{loginUsername || "admin"}</div>
                        <div className="text-[11px] text-slate-400 font-medium">{isReadOnlyUser ? "User (View Only)" : "Administrator"}</div>
                      </div>
                    </div>
                  </div>
                </>
              )}
            </div>

            <div className="h-4 md:h-5 w-px bg-white/30 shrink-0" />

            <button
              onClick={handleLogout}
              className="hover:text-white/80 cursor-pointer hover:underline font-medium text-white leading-none"
            >
              Logout
            </button>

            <div className="h-4 md:h-5 w-px bg-white/30 shrink-0" />

            {/* Help Dropdown Menu */}
            <div className="relative flex items-center">
              <button
                onClick={() => setIsHelpDropdownOpen(!isHelpDropdownOpen)}
                className="hover:text-white/80 cursor-pointer flex items-center gap-1 font-medium text-white focus:outline-none leading-none"
              >
                <span className="leading-none">Help</span>
                <ChevronDown className={`w-3.5 h-3.5 md:w-4 md:h-4 transition-transform shrink-0 ${isHelpDropdownOpen ? "rotate-180" : ""}`} />
              </button>

              {isHelpDropdownOpen && (
                <>
                  {/* Invisible backdrop to dismiss dropdown */}
                  <div
                    className="fixed inset-0 z-[55]"
                    onClick={() => setIsHelpDropdownOpen(false)}
                  />
                  <div className="absolute right-0 top-full mt-2 w-44 bg-white rounded-md shadow-2xl border border-slate-200 py-1.5 z-[60] text-slate-800 animate-fade-in text-xs font-normal overflow-hidden">
                    <button
                      onClick={() => {
                        setIsHelpDropdownOpen(false);
                        setIsUserGuideModalOpen(true);
                      }}
                      className="w-full text-left px-4 py-2 hover:bg-slate-100 hover:text-slate-900 transition-colors flex items-center justify-between cursor-pointer"
                    >
                      User Guide
                    </button>
                    <button
                      onClick={() => {
                        setIsHelpDropdownOpen(false);
                        setIsReleaseNotesModalOpen(true);
                      }}
                      className="w-full text-left px-4 py-2 hover:bg-slate-100 hover:text-slate-900 transition-colors flex items-center justify-between cursor-pointer"
                    >
                      Release Notes
                    </button>
                    <div className="border-t border-slate-200 my-1"></div>
                    <button
                      onClick={() => {
                        setIsHelpDropdownOpen(false);
                        setIsAboutModalOpen(true);
                      }}
                      className="w-full text-left px-4 py-2 hover:bg-slate-100 hover:text-slate-900 transition-colors flex items-center justify-between cursor-pointer font-medium"
                    >
                      About
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      </header>

      {/* Main Container Layout with Left Navigation Sidebar */}
      <div className="flex-1 flex min-h-0 relative overflow-hidden">
        {/* Left Sidebar Menu Panel - Red Theme matching exact reference format */}
        <aside
          className={`${isSidebarCollapsed ? "w-14 sm:w-16" : "w-48 sm:w-52"
            } transition-all duration-200 bg-[#680505] text-white flex flex-col shrink-0 border-r border-[#4d0000] font-semibold select-none z-20 h-full overflow-hidden`}
        >
          <div className="py-1 space-y-0.5 overflow-y-auto flex-1">
            {sidebarTabs.map((t) => {
              const Icon = t.icon;
              const isActive =
                activeTab === t.id ||
                (t.id === "global_inventory" && activeTab === "inventory_details");
              return (
                <button
                  key={t.id}
                  onClick={() => setActiveTab(t.id as any)}
                  title={isSidebarCollapsed ? t.label : undefined}
                  className={`w-full text-left flex items-center cursor-pointer transition-colors ${isSidebarCollapsed
                      ? "justify-center px-2 py-3"
                      : "justify-between px-4 py-2.5"
                    } ${isActive
                      ? "bg-[#e3e8ee] text-[#680505] font-bold shadow-xs"
                      : "text-white hover:bg-[#520000]"
                    }`}
                >
                  <div
                    className={`flex items-center ${isSidebarCollapsed ? "justify-center" : "gap-3 min-w-0"
                      }`}
                  >
                    <Icon
                      className={`w-4.5 h-4.5 shrink-0 ${isActive ? "text-[#680505]" : "text-white"
                        }`}
                    />
                    {!isSidebarCollapsed && (
                      <span className="text-sm font-bold tracking-tight truncate">
                        {t.label}
                      </span>
                    )}
                  </div>
                  {!isSidebarCollapsed && (
                    <ChevronsRight
                      className={`w-4 h-4 shrink-0 ${isActive ? "text-[#680505]" : "text-white"
                        }`}
                    />
                  )}
                </button>
              );
            })}
          </div>
        </aside>

        {/* Right Main Workplace Area - Scrollable */}
        <main className="flex-1 overflow-y-auto p-2 sm:p-3 bg-[#dce1e7] flex flex-col justify-start min-h-0 h-full">
          {loading ? (
            <div className="flex flex-col items-center justify-center py-24 space-y-4">
              <RefreshCw className="w-8 h-8 text-[#7a0c0c] animate-spin" />
              <p className="text-xs font-black uppercase tracking-wider text-slate-600 font-mono">
                Querying Fleet Environment Configuration...
              </p>
            </div>
          ) : error ? (
            <div className="bg-rose-50 border border-rose-200 rounded p-6 text-center max-w-lg mx-auto my-12 space-y-4 shadow-sm">
              <Info className="w-10 h-10 text-rose-600 mx-auto" />
              <div className="space-y-1">
                <h4 className="text-xs font-black text-rose-950 uppercase tracking-wider font-mono">Gateway Communication Failed</h4>
                <p className="text-[11px] text-rose-700 leading-relaxed font-bold">{error}</p>
              </div>
              <button
                onClick={fetchServers}
                className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded font-black uppercase text-[10px] tracking-wider transition-colors cursor-pointer font-mono"
              >
                Retry Connection
              </button>
            </div>
          ) : (
            // Keep-alive panels: all views stay mounted; only CSS display toggles.
            // This prevents component tree destruction on tab switch, which was
            // causing module-level caches (GLOBAL_INVENTORY_CACHE_STORE, etc.)
            // to re-initialize and useEffect hooks to re-fire network requests.
            <div className="w-full">
              <div style={{ display: activeTab === "dashboard" ? undefined : "none" }}>
                <Dashboard
                  servers={servers}
                  serverStatuses={serverStatuses}
                  alerts={alerts}
                  onSelectServer={handleSelectServer}
                  onRefreshTelemetry={() => runHardwareScan(true)}
                />
              </div>

              <div style={{ display: activeTab === "hierarchy" ? undefined : "none" }}>
                <ErrorBoundary>
                  <HierarchyView
                    servers={servers}
                    serverStatuses={serverStatuses}
                    onSelectServer={handleSelectServer}
                    onOpenInventoryDetails={(id) => {
                      if (id) setActiveServerId(id);
                      setActiveTab("inventory_details");
                    }}
                    selectedServerId={activeServerId}
                    alerts={alerts}
                    isReadOnlyUser={isReadOnlyUser}
                    onEditServer={(server) => handleStartEditNode(server)}
                    onDeleteServer={(id) => handleDeleteNode(id)}
                  />
                </ErrorBoundary>
              </div>

              <div style={{ display: activeTab === "global_inventory" ? undefined : "none" }}>
                <GlobalInventory
                  servers={servers}
                  serverStatuses={serverStatuses}
                  isReadOnlyUser={isReadOnlyUser}
                  onSelectServer={handleSelectServer}
                  onAddServer={() => {
                    if (!isReadOnlyUser) setShowAddNodeModal(true);
                  }}
                  onEditServer={(server) => handleStartEditNode(server)}
                  onDeleteServer={(id) => handleDeleteNode(id)}
                  onDeleteServers={(ids) => handleDeleteNodes(ids)}
                />
              </div>

              <div style={{ display: activeTab === "events" ? undefined : "none" }}>
                <EventsView
                  alerts={alerts}
                  isReadOnlyUser={isReadOnlyUser}
                  onClearAlerts={clearAlertHistory}
                  onScan={() => runHardwareScan(true)}
                  isScanning={isScanning}
                  lastScanTime={lastScanTime}
                  onSelectServer={handleSelectServer}
                  servers={servers}
                />
              </div>

              <div style={{ display: activeTab === "reliability" ? undefined : "none" }}>
                <ReliabilityView servers={servers} serverStatuses={serverStatuses} onSelectServer={handleSelectServer} />
              </div>

              <div style={{ display: activeTab === "deploy" ? undefined : "none" }} className="flex-1 flex flex-col min-h-0">
                <DeployView
                  servers={servers}
                  serverStatuses={serverStatuses}
                  isReadOnlyUser={isReadOnlyUser}
                  onSelectServer={handleSelectServer}
                  onUpdateServer={(updatedServer) => {
                    setServers((prev) => prev.map((s) => (s.id === updatedServer.id ? updatedServer : s)));
                  }}
                />
              </div>

              <div style={{ display: activeTab === "network_ports" ? undefined : "none" }} className="flex-1 flex flex-col min-h-0">
                <NetworkPortsView servers={servers} isReadOnlyUser={isReadOnlyUser} />
              </div>

              <div style={{ display: activeTab === "sustainability" ? undefined : "none" }}>
                <SustainabilityView servers={servers} alerts={alerts} serverStatuses={serverStatuses} />
              </div>

              <div style={{ display: activeTab === "reports" ? undefined : "none" }} className="flex-1 flex flex-col">
                <ReportsView servers={servers} />
              </div>

              <div style={{ display: activeTab === "settings" ? undefined : "none" }}>
                <SettingsView
                  activeUsername={loginUsername || localStorage.getItem("tyrone_user") || "admin"}
                  isReadOnlyUser={isReadOnlyUser}
                  onUpdateUsername={(newName) => {
                    setLoginUsername(newName);
                    try {
                      localStorage.setItem("tyrone_user", newName);
                    } catch (_) { }
                  }}
                />
              </div>
            </div>
          )}
        </main>
      </div>

      {/* Floating AI Chatbot overlay */}
      {showChatbot && (
        <div className="fixed bottom-4 right-4 z-50 w-96 max-w-full shadow-2xl">
          <DashboardChatbot servers={servers} alerts={alerts} onClose={() => setShowChatbot(false)} />
        </div>
      )}

      {/* Error Alert System Management Modal */}
      {showErrorAlertsModal && (() => {
        const parsedAlerts = alerts.map((al) => {
          const parsed = parseSelEventMessage(al.message, al.timestamp, al.severity);
          const effectiveSeverity = al.severity || parsed.severity;
          return {
            ...al,
            effectiveSeverity,
            displaySummary: parsed.isStructuredSel ? parsed.title : al.message,
            displayTime: parsed.timestamp || al.timestamp || "—",
            metaLabel: parsed.isStructuredSel
              ? [parsed.direction, parsed.sensorNumber ? `Sensor #${parsed.sensorNumber}` : "", parsed.recordId ? `Rec #${parsed.recordId}` : ""].filter(Boolean).join(" · ")
              : ""
          };
        });
        const filteredAlerts = parsedAlerts.filter((al) => {
          if (alertSeverityFilter !== "ALL" && al.effectiveSeverity !== alertSeverityFilter) return false;
          if (alertSearch.trim()) {
            const q = alertSearch.trim().toLowerCase();
            return (
              String(al.server || "").toLowerCase().includes(q) ||
              String(al.type || "").toLowerCase().includes(q) ||
              String(al.message || "").toLowerCase().includes(q) ||
              String(al.displaySummary || "").toLowerCase().includes(q)
            );
          }
          return true;
        });
        const critCount = parsedAlerts.filter((a) => a.effectiveSeverity === "Critical").length;
        const warnCount = parsedAlerts.filter((a) => a.effectiveSeverity === "Warning").length;

        return (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs select-none">
          <div className="bg-white border border-slate-300 rounded shadow-2xl max-w-6xl w-full overflow-hidden text-slate-800 text-xs flex flex-col max-h-[88vh]">

            {/* Header */}
            <div className="bg-[#7a0c0c] text-white px-5 py-3 flex items-center justify-between font-sans shrink-0">
              <div className="flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-red-300 animate-pulse" />
                <span className="font-bold text-sm tracking-wide">Real-Time Hardware & System Alerts</span>
              </div>
              <button type="button" onClick={() => setShowErrorAlertsModal(false)} className="text-white/80 hover:text-white cursor-pointer p-0.5">
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Body */}
            <div className="p-5 font-sans flex-1 min-h-0 flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-50 p-3 border border-slate-200 rounded shrink-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  {(["ALL", "Critical", "Warning", "OK"] as const).map((sev) => (
                    <button
                      key={sev}
                      type="button"
                      onClick={() => setAlertSeverityFilter(sev)}
                      className={`px-2.5 py-1 rounded text-[11px] font-bold cursor-pointer border transition-colors ${
                        alertSeverityFilter === sev
                          ? "bg-[#7a0c0c] text-white border-[#7a0c0c]"
                          : "bg-white text-slate-700 border-slate-300 hover:bg-slate-100"
                      }`}
                    >
                      {sev === "ALL" ? `All (${parsedAlerts.length})` : sev === "Critical" ? `Critical (${critCount})` : sev === "Warning" ? `Warning (${warnCount})` : `Info / OK (${parsedAlerts.length - critCount - warnCount})`}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={alertSearch}
                    onChange={(e) => setAlertSearch(e.target.value)}
                    placeholder="Filter by server IP, type, or message..."
                    className="w-56 px-2.5 py-1 bg-white border border-slate-300 rounded text-xs focus:outline-none focus:border-[#7a0c0c]"
                  />
                  {!isReadOnlyUser && (
                    <button
                      onClick={clearAlertHistory}
                      className="px-3 py-1 bg-slate-200 hover:bg-slate-300 text-slate-700 font-bold rounded text-[11px] cursor-pointer flex items-center gap-1"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Clear Alerts</span>
                    </button>
                  )}
                </div>
              </div>

              {filteredAlerts.length === 0 ? (
                <div className="bg-emerald-50 border border-emerald-200 rounded p-8 text-center space-y-2">
                  <CheckCircle2 className="w-8 h-8 text-emerald-600 mx-auto" />
                  <h4 className="text-xs font-bold text-emerald-900">No Matching System Alerts</h4>
                  <p className="text-[11px] text-emerald-700">No hardware faults or warning entries match the selected filter.</p>
                </div>
              ) : (
                <div className="border border-slate-200 rounded overflow-auto flex-1 min-h-0">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead className="bg-slate-100 text-slate-700 font-bold uppercase tracking-wider text-[10px] sticky top-0 z-10 border-b border-slate-300">
                      <tr>
                        <th className="p-2.5 border-r border-slate-200 w-10 text-center">#</th>
                        <th className="p-2.5 border-r border-slate-200 w-24">Severity</th>
                        <th className="p-2.5 border-r border-slate-200 w-28">Category</th>
                        <th className="p-2.5 border-r border-slate-200 w-32">Server</th>
                        <th className="p-2.5 border-r border-slate-200">Alert Summary & Details</th>
                        <th className="p-2.5 w-40 text-right">Timestamp</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 text-[11px]">
                      {filteredAlerts.map((al, idx) => (
                        <tr key={al.id} className="hover:bg-slate-50 align-top">
                          <td className="p-2.5 border-r border-slate-100 text-center font-mono text-slate-400">
                            {idx + 1}
                          </td>
                          <td className="p-2.5 border-r border-slate-100 whitespace-nowrap">
                            <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                              al.effectiveSeverity === "Critical"
                                ? "bg-red-100 text-red-700 border border-red-200"
                                : al.effectiveSeverity === "Warning"
                                ? "bg-amber-100 text-amber-800 border border-amber-200"
                                : "bg-emerald-100 text-emerald-800 border border-emerald-200"
                            }`}>
                              {al.effectiveSeverity}
                            </span>
                          </td>
                          <td className="p-2.5 border-r border-slate-100 font-semibold text-slate-700 whitespace-nowrap">
                            {al.type || "System"}
                          </td>
                          <td className="p-2.5 border-r border-slate-100 font-mono text-blue-700 font-bold whitespace-nowrap">
                            {al.server}
                          </td>
                          <td className="p-2.5 border-r border-slate-100 text-slate-700 whitespace-normal break-words leading-snug">
                            <div className="font-semibold text-slate-800">{al.displaySummary}</div>
                            {al.metaLabel && (
                              <div className="text-[10px] font-mono text-slate-500 mt-0.5">{al.metaLabel}</div>
                            )}
                          </td>
                          <td className="p-2.5 text-right font-mono text-slate-500 text-[10px] whitespace-nowrap">
                            {al.displayTime}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Footer */}
            <div className="p-3 px-5 bg-slate-100 flex items-center justify-between border-t border-slate-200 shrink-0">
              <span className="text-[11px] text-slate-500 font-mono">
                Showing {filteredAlerts.length} of {parsedAlerts.length} alert entries
              </span>
              <button
                type="button"
                onClick={() => setShowErrorAlertsModal(false)}
                className="px-5 py-1.5 bg-[#7a0c0c] hover:bg-[#590808] text-white font-bold rounded cursor-pointer text-xs"
              >
                Close
              </button>
            </div>

          </div>
        </div>
        );
      })()}

      {/* Add Server Node Profile Modal (unified AddDeviceModal with rich Device Capacities) */}
      <AddDeviceModal
        isOpen={!isReadOnlyUser && showAddNodeModal}
        onClose={() => setShowAddNodeModal(false)}
        onAddDevice={(newDev) => {
          if (isReadOnlyUser) return;
          if (newDev) {
            const devIp = (newDev.bmcIp || newDev.ip || "").trim();
            const devId = newDev.id || `srv-${devIp}`;
            try {
              const rawDel = localStorage.getItem("tyrone_deleted_keys");
              if (rawDel) {
                const delSet = new Set<string>(JSON.parse(rawDel));
                const ipLower = devIp.toLowerCase();
                const toRemove: string[] = [];
                delSet.forEach(k => {
                  const lk = String(k).toLowerCase();
                  if (lk === devId.toLowerCase() || (ipLower && (lk === ipLower || lk.includes(ipLower) || ipLower.includes(lk)))) {
                    toRemove.push(k);
                  }
                });
                toRemove.forEach(k => delSet.delete(k));
                localStorage.setItem("tyrone_deleted_keys", JSON.stringify(Array.from(delSet)));
              }
            } catch (_) {}

            const devObj: ServerProfile = {
              id: devId,
              name: newDev.name || `Server (${devIp})`,
              bmcIp: devIp,
              bmcUsername: newDev.bmcUsername || newDev.username || "admin",
              bmcPassword: newDev.bmcPassword || newDev.password || "",
              osIp: newDev.osIp || devIp,
              osUsername: newDev.osUsername || "root",
              osPassword: newDev.osPassword || "",
              osSshPort: 22,
              weight: newDev.weight || newDev.weightKg || "22.8 kg",
              weightKg: newDev.weightKg || newDev.weight || "22.8 kg",
              size: newDev.size || newDev.sizeU || "2U",
              sizeU: newDev.sizeU || newDev.size || "2U",
              deratedPowerW: newDev.deratedPowerW || newDev.powerW || 750,
              powerW: newDev.powerW || newDev.deratedPowerW || 750,
              isCustom: true,
              rack: newDev.rack || "Rack 1",
              model: newDev.model,
              vendor: newDev.vendor || newDev.category || "SM",
              category: newDev.category || "SM",
              serialNumber: newDev.serialNumber || newDev.serial,
              chassisUri: newDev.chassisUri
            };
            setServers(prev => [...prev.filter(s => s.id !== devId && s.bmcIp !== devIp), devObj]);
            setActiveServerId(devId);
          }
          fetchServers();
          setShowAddNodeModal(false);
        }}
      />

      {/* Edit Server Node Modal Overlay */}
      <AnimatePresence>
        {showEditNodeModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 0.6 }}
              exit={{ opacity: 0 }}
              onClick={() => setShowEditNodeModal(false)}
              className="absolute inset-0 bg-slate-950/80 backdrop-blur-sm"
            />

            <motion.div
              initial={{ scale: 0.95, opacity: 0, y: 15 }}
              animate={{ scale: 1, opacity: 1, y: 0 }}
              exit={{ scale: 0.95, opacity: 0, y: 15 }}
              transition={{ type: "spring", duration: 0.3 }}
              className="bg-white border-2 border-[#7a0c0c] text-slate-850 rounded-lg max-w-xl w-full p-6 font-sans shadow-2xl relative z-10 text-left"
            >
              <button
                onClick={() => setShowEditNodeModal(false)}
                className="absolute top-4 right-4 text-slate-400 hover:text-red-700 transition-colors cursor-pointer p-1 rounded hover:bg-red-50"
              >
                <X className="w-5 h-5" />
              </button>

              <div className="flex items-center gap-3 border-b border-slate-200 pb-3 mb-4">
                <div className="p-2 bg-red-50 border border-red-200 rounded text-[#7a0c0c]">
                  <Pencil className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-xs font-bold tracking-wider uppercase text-[#7a0c0c] font-mono">
                    {isReadOnlyUser ? "Edit Server Name" : "Edit Server Node Profile"}
                  </h3>
                  <p className="text-[10px] text-slate-500 font-medium tracking-wide mt-0.5">
                    {isReadOnlyUser
                      ? "User account: you can edit the server name only (all other settings are view-only)"
                      : "Update BMC IP & target connection credentials"}
                  </p>
                </div>
              </div>

              <form onSubmit={handleEditNodeSubmit} className="space-y-4 text-slate-700 font-sans">
                {editNodeFormError && (
                  <div className="p-3 bg-rose-50 border border-rose-200 rounded text-rose-700 text-xs font-bold flex items-start gap-2">
                    <div className="mt-0.5 p-0.5 bg-rose-600 text-white rounded font-bold text-[10px] leading-none">!</div>
                    <div>{editNodeFormError}</div>
                  </div>
                )}

                <div className="space-y-1">
                  <label className="text-[9px] font-bold uppercase tracking-wider text-slate-600 block">
                    Server Node Identifier Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={editNodeName}
                    onChange={(e) => setEditNodeName(e.target.value)}
                    className="w-full px-3 py-1.5 bg-slate-50 border border-slate-300 rounded font-mono text-xs text-slate-800 focus:outline-none focus:border-[#7a0c0c]"
                  />
                </div>

                <div className="space-y-3 pt-1 border-t border-slate-200">
                  <span className="text-[10px] font-bold uppercase text-[#7a0c0c] tracking-wider font-mono">
                    1. Out-Of-Band Controller (BMC Redfish API)
                  </span>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="space-y-1 sm:col-span-2">
                      <label className="text-[9px] font-bold uppercase tracking-wider text-slate-600 block">
                        BMC IP / Hostname *
                      </label>
                      <input
                        type="text"
                        required
                        disabled={isReadOnlyUser}
                        value={editNodeBmcIp}
                        onChange={(e) => setEditNodeBmcIp(e.target.value)}
                        className="w-full px-3 py-1.5 bg-slate-50 border border-slate-300 rounded font-mono text-xs text-slate-800 focus:outline-none focus:border-[#7a0c0c] disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-[9px] font-bold uppercase tracking-wider text-slate-600 block">
                        BMC User
                      </label>
                      <input
                        type="text"
                        disabled={isReadOnlyUser}
                        value={editNodeBmcUsername}
                        onChange={(e) => setEditNodeBmcUsername(e.target.value)}
                        className="w-full px-3 py-1.5 bg-slate-50 border border-slate-300 rounded font-mono text-xs text-slate-800 focus:outline-none focus:border-[#7a0c0c] disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed"
                      />
                    </div>
                  </div>

                  <div className="space-y-1">
                    <label className="text-[9px] font-bold uppercase tracking-wider text-slate-600 block">
                      BMC Password
                    </label>
                    <div className="relative">
                      <input
                        type={showEditPassword && !isReadOnlyUser ? "text" : "password"}
                        disabled={isReadOnlyUser}
                        value={editNodeBmcPassword}
                        onChange={(e) => setEditNodeBmcPassword(e.target.value)}
                        className="w-full px-3 py-1.5 pr-10 bg-slate-50 border border-slate-300 rounded font-mono text-xs text-slate-800 focus:outline-none focus:border-[#7a0c0c] disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed"
                      />
                      <button
                        type="button"
                        onClick={() => setShowEditPassword(!showEditPassword)}
                        className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-800 cursor-pointer p-1"
                        title={showEditPassword ? "Hide password" : "Show password"}
                      >
                        {showEditPassword ? <EyeOff className="w-4 h-4 text-slate-600" /> : <Eye className="w-4 h-4 text-slate-600" />}
                      </button>
                    </div>
                  </div>
                </div>

                <div className="space-y-3 pt-2 border-t border-slate-200">
                  <span className="text-[10px] font-bold uppercase text-[#7a0c0c] tracking-wider font-mono">
                    2. Physical & Power Attributes
                  </span>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
                    <div className="flex flex-col justify-between h-full space-y-1">
                      <label className="text-[9px] font-bold uppercase tracking-wider text-slate-600 block leading-tight">
                        Assigned Rack
                      </label>
                      <select
                        disabled={isReadOnlyUser}
                        value={editNodeRack}
                        onChange={(e) => setEditNodeRack(e.target.value)}
                        className="w-full px-3 py-1.5 bg-slate-50 border border-slate-300 rounded font-mono text-xs text-slate-800 focus:outline-none focus:border-[#7a0c0c] disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed"
                      >
                        {["Rack 1", "Rack 2", "Rack 3", "Rack 4"].map(rk => (
                          <option key={rk} value={rk}>{rk}</option>
                        ))}
                      </select>
                    </div>
                    <div className="flex flex-col justify-between h-full space-y-1">
                      <label className="text-[9px] font-bold uppercase tracking-wider text-slate-600 block leading-tight">
                        Weight (kg)
                      </label>
                      <input
                        type="text"
                        disabled={isReadOnlyUser}
                        value={editNodeWeight}
                        onChange={(e) => setEditNodeWeight(e.target.value)}
                        placeholder="22.8 kg"
                        className="w-full px-3 py-1.5 bg-slate-50 border border-slate-300 rounded font-mono text-xs text-slate-800 focus:outline-none focus:border-[#7a0c0c] disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed"
                      />
                    </div>
                    <div className="flex flex-col justify-between h-full space-y-1">
                      <label className="text-[9px] font-bold uppercase tracking-wider text-slate-600 block leading-tight">
                        Form Factor / Size
                      </label>
                      <input
                        type="text"
                        disabled={isReadOnlyUser}
                        value={editNodeSize}
                        onChange={(e) => setEditNodeSize(e.target.value)}
                        placeholder="2U"
                        className="w-full px-3 py-1.5 bg-slate-50 border border-slate-300 rounded font-mono text-xs text-slate-800 focus:outline-none focus:border-[#7a0c0c] disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed"
                      />
                    </div>
                    <div className="flex flex-col justify-between h-full space-y-1">
                      <label className="text-[9px] font-bold uppercase tracking-wider text-slate-600 block leading-tight">
                        Power Capacity (W)
                      </label>
                      <input
                        type="text"
                        disabled={isReadOnlyUser}
                        value={editNodeDeratedPowerW}
                        onChange={(e) => setEditNodeDeratedPowerW(e.target.value)}
                        placeholder="750"
                        className="w-full px-3 py-1.5 bg-slate-50 border border-slate-300 rounded font-mono text-xs text-slate-800 focus:outline-none focus:border-[#7a0c0c] disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed"
                      />
                    </div>
                  </div>
                </div>

                <div className="border-t border-slate-200 pt-3 mt-4 flex items-center justify-end gap-2 font-mono">
                  <button
                    type="button"
                    onClick={() => setShowEditNodeModal(false)}
                    className="px-4 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded font-bold uppercase text-xs transition-colors cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isSubmittingNode}
                    className="px-5 py-1.5 bg-[#7a0c0c] hover:bg-[#590808] text-white rounded font-bold uppercase text-xs transition-all disabled:opacity-50 cursor-pointer shadow-sm flex items-center gap-1.5"
                  >
                    {isSubmittingNode && <RefreshCw className="w-3 h-3 animate-spin text-white" />}
                    <span>{isSubmittingNode ? "Validating & Saving..." : "Update Server Node"}</span>
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Help Modals */}
      <AboutModal
        isOpen={isAboutModalOpen}
        onClose={() => setIsAboutModalOpen(false)}
        serverCount={servers.length}
      />
      <UserGuideModal
        isOpen={isUserGuideModalOpen}
        onClose={() => setIsUserGuideModalOpen(false)}
      />
      <ReleaseNotesModal
        isOpen={isReleaseNotesModalOpen}
        onClose={() => setIsReleaseNotesModalOpen(false)}
      />
    </div>
  );
}
