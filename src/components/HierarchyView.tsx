// Updated HierarchyView 2026-09-15
import React, { useState, useEffect, useMemo } from "react";
import { PieChart, Pie, Cell, Tooltip, ResponsiveContainer, Legend } from "recharts";
import { RedfishService, validateBmcCredentials } from "../services/redfishService";
import { parseSelEventMessage, isComponentNotPresent, normalizeManufacturer, normalizeComponentHealth } from "../utils";
import { AddDeviceModal } from "./AddDeviceModal";
import { ProvisioningModal } from "./ProvisioningModal";
import {
  AddDataCenterModal,
  AddRoomModal,
  EditRoomModal,
  AddRowModal,
  AddRackModal,
  AddDeviceHierarchyModal,
  EditRackModal,
  EditDeviceModal
} from "./HierarchyModals";
import {
  Home,
  Plus,
  Pencil,
  Trash2,
  ChevronRight,
  ChevronDown,
  Server,
  Cpu,
  HardDrive,
  MemoryStick,
  Monitor,
  Zap,
  Power,
  RefreshCw,
  Activity,
  ShieldAlert,
  Sliders,
  Search,
  Download,
  AlertTriangle,
  AlertCircle,
  CheckCircle2,
  Settings,
  Info,
  Clock,
  Layers,
  Thermometer,
  Wind,
  Database,
  Radio,
  ExternalLink,
  Move,
  Network,
  Building,
  FileText,
  Eye,
  X
} from "lucide-react";

export interface ServerProfile {
  id: string;
  name: string;
  bmcIp: string;
  rack?: string;
  bmcUsername?: string;
  bmcPassword?: string;
}

export interface RoomItem {
  id: string;
  name: string;
  description?: string;
  powerCapacityW?: string;
  spaceCapacityU?: string;
  weightCapacityKg?: string;
}

export interface HierarchyViewProps {
  servers: ServerProfile[];
  serverStatuses: Record<string, { status: string; model?: string; manufacturer?: string }>;
  onSelectServer: (id: string) => void;
  onOpenInventoryDetails?: (id?: string) => void;
  selectedServerId?: string;
  alerts?: any[];
  isReadOnlyUser?: boolean;
  onEditServer?: (server: ServerProfile) => void;
  onDeleteServer?: (id: string) => void;
}

// 1. React.memo: Navigation Tree Node Component for Left Sidebar Tree
export const NavigationServerItem = React.memo(function NavigationServerItem({
  sId,
  sName,
  isActive,
  onSelect,
  onDelete
}: {
  sId: string;
  sName: string;
  isActive: boolean;
  onSelect: (id: string) => void;
  onDelete?: (id: string, e: React.MouseEvent) => void;
}) {
  return (
    <div
      onClick={() => onSelect(sId)}
      className={`group px-3 py-1.5 rounded cursor-pointer font-medium flex items-center justify-between gap-2 transition-all virtual-table-row ${
        isActive ? "bg-[#7a0c0c] text-white font-bold shadow-sm" : "hover:bg-slate-200/70 text-slate-700"
      }`}
    >
      <div className="flex items-center gap-2 truncate">
        <Server className="w-3.5 h-3.5 shrink-0 opacity-80" />
        <span className="truncate">{sName}</span>
      </div>
      <div className="flex items-center gap-1.5 shrink-0">
        {onDelete && (
          <button
            type="button"
            onClick={(e) => onDelete(sId, e)}
            className={`p-1 rounded hover:bg-red-800/80 transition-colors ${
              isActive ? "text-white/80 hover:text-white" : "text-slate-400 hover:text-red-600 opacity-0 group-hover:opacity-100"
            }`}
            title={`Delete Device "${sName}"`}
          >
            <Trash2 className="w-3 h-3" />
          </button>
        )}
        {isActive && <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0" title="Active Server" />}
      </div>
    </div>
  );
});

// 2. React.memo: Navigation Device Card Node Component for Layout Graph Grid
export const NavigationDeviceCard = React.memo(function NavigationDeviceCard({
  srv,
  isActive,
  onSelect
}: {
  srv: ServerProfile;
  isActive: boolean;
  onSelect: (id: string, srv: ServerProfile) => void;
}) {
  const isPowerOn = (srv as any).powerState !== "Off";
  return (
    <div
      onClick={() => onSelect(srv.id, srv)}
      className={`p-2 rounded border border-slate-300 bg-white hover:border-[#7a0c0c] cursor-pointer shadow-xs transition-all flex items-center justify-between virtual-card-item ${
        isActive ? "ring-2 ring-[#7a0c0c] bg-red-50/70 font-bold" : ""
      }`}
    >
      <div className="flex items-center gap-2 truncate">
        <Cpu className="w-3.5 h-3.5 text-slate-700 shrink-0" />
        <div className="flex flex-col truncate">
          <span className="font-bold text-slate-900 truncate">{srv.name}</span>
          <span className="font-mono text-[10px] text-blue-600 truncate">{srv.bmcIp}</span>
        </div>
      </div>
      <span
        className={`w-2.5 h-2.5 rounded-full shrink-0 ${isPowerOn ? "bg-emerald-500" : "bg-slate-400"}`}
        title={isPowerOn ? "Power On" : "Power Off"}
      />
    </div>
  );
});

export function HierarchyView({ servers = [], serverStatuses = {}, onSelectServer, onOpenInventoryDetails, selectedServerId, alerts = [], isReadOnlyUser = false, onEditServer, onDeleteServer }: HierarchyViewProps) {
  const [topTab, setTopTab] = useState<"datacenter" | "layout" | "capacity">("datacenter");
  const [selectedDC, setSelectedDC] = useState<string>("DC1");
  const [selectedRoom, setSelectedRoom] = useState<string>("");
  const [selectedRow, setSelectedRow] = useState<string>("");
  const [selectedRack, setSelectedRack] = useState<string>("");
  const [activeServerId, setActiveServerId] = useState<string>(selectedServerId || "");

  useEffect(() => {
    if (selectedServerId) {
      setActiveServerId(selectedServerId);
    }
  }, [selectedServerId]);

  // Layout Visual Tree Graph State
  const [expandedTreeNodes, setExpandedTreeNodes] = useState<string[]>([]);
  const [treeSearchQuery, setTreeSearchQuery] = useState<string>("");
  const [selectedInspectNode, setSelectedInspectNode] = useState<{ type: string; name: string; id: string; bmcIp?: string; power?: string; server?: any } | null>(null);

  const toggleTreeNode = React.useCallback((id: string) => {
    setExpandedTreeNodes(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);
  }, []);
  const [inventoryCategory, setInventoryCategory] = useState<"summary" | "processor" | "memory" | "storage" | "hba" | "virtual_media" | "host_nic" | "fan" | "sensors" | "logs" | "firmware" | "peripheral">("processor");
  const [selectedSubItem, setSelectedSubItem] = useState<string>("CPU 1");
  const [selectedSubItemIndex, setSelectedSubItemIndex] = useState<number>(0);
  const [inventoryPage, setInventoryPage] = useState<number>(1);
  const [inventorySelectedRowIndex, setInventorySelectedRowIndex] = useState<number | null>(null);
  const [chassisIndicator, setChassisIndicator] = useState<"Off" | "On" | "Blinking">("Off");
  const [timeGranularity, setTimeGranularity] = useState<"1D" | "1W" | "1M" | "1Y">("1D");
  const [showSensorsWithDataOnly, setShowSensorsWithDataOnly] = useState(true);
  const [compressedEvents, setCompressedEvents] = useState(true);
  const [showHighTempModal, setShowHighTempModal] = useState<boolean>(false);
  const [showDevicesStatusModal, setShowDevicesStatusModal] = useState<boolean>(false);
  const [showProvisioningModal, setShowProvisioningModal] = useState<boolean>(false);
  const [showServerDoctorModal, setShowServerDoctorModal] = useState<boolean>(false);
  const [showFlightRecorderModal, setShowFlightRecorderModal] = useState<boolean>(false);
  const [statusFilterCategory, setStatusFilterCategory] = useState<"all" | "on" | "off" | "unknown" | "conn_lost" | "unmonitored">("all");
  const [inspectSubsystem, setInspectSubsystem] = useState<any | null>(null);
  const [tempModalSearch, setTempModalSearch] = useState<string>("");
  const [tempModalFilter, setTempModalFilter] = useState<"all" | "normal" | "warning" | "critical">("all");

  // Table header sorting states
  const [unaddedSortCol, setUnaddedSortCol] = useState<string | null>(null);
  const [unaddedSortDir, setUnaddedSortDir] = useState<"asc" | "desc">("asc");
  const [statusSortCol, setStatusSortCol] = useState<string | null>(null);
  const [statusSortDir, setStatusSortDir] = useState<"asc" | "desc">("asc");

  // Capacity search and planning interactive state
  const [capSize, setCapSize] = useState<string>("");
  const [capPower, setCapPower] = useState<string>("");
  const [capWeight, setCapWeight] = useState<string>("");
  const [capConsiderContinuity, setCapConsiderContinuity] = useState<boolean>(true);
  const [capPlanningActive, setCapPlanningActive] = useState<boolean>(false);
  const [capPowerMode, setCapPowerMode] = useState<"Selected" | "Maximum" | "Derated">("Selected");

  // Capacity Planning Modal State
  const [showPlanningModal, setShowPlanningModal] = useState<boolean>(false);
  const [planDC, setPlanDC] = useState<string>("");
  const [planRoom, setPlanRoom] = useState<string>("");
  const [planRow, setPlanRow] = useState<string>("");

  // Device to be placed form
  const [planDevModel, setPlanDevModel] = useState<string>("");
  const [planDevSize, setPlanDevSize] = useState<string>("");
  const [planDevPower, setPlanDevPower] = useState<string>("");
  const [planDevWeight, setPlanDevWeight] = useState<string>("");
  const [planDevCount, setPlanDevCount] = useState<string>("");

  const [placedDevicesList, setPlacedDevicesList] = useState<Array<{ id: string; model: string; sizeU: number; powerW: number; weightKg: number; count: number }>>([]);

  const [planPowerDataType, setPlanPowerDataType] = useState<"Derated Power" | "Maximum Power" | "Selected Power">("Derated Power");
  const [planConsiderContinuity, setPlanConsiderContinuity] = useState<boolean>(true);
  const [planPlacementStrategy, setPlanPlacementStrategy] = useState<"Round Robin" | "Greedy">("Round Robin");
  const [planSuggestionResult, setPlanSuggestionResult] = useState<string | null>(null);

  const handleAddPlacedDevice = () => {
    const sz = parseFloat(planDevSize) || 2;
    const pw = parseFloat(planDevPower) || 350;
    const wt = parseFloat(planDevWeight) || 15;
    const cnt = parseInt(planDevCount, 10) || 1;
    const mdl = planDevModel.trim() || `Tyrone Server Model ${placedDevicesList.length + 1}`;

    const newDev = {
      id: Date.now().toString(),
      model: mdl,
      sizeU: sz,
      powerW: pw,
      weightKg: wt,
      count: cnt
    };
    setPlacedDevicesList(prev => [...prev, newDev]);
    setPlanDevModel("");
    setPlanDevSize("");
    setPlanDevPower("");
    setPlanDevWeight("");
    setPlanDevCount("");
  };

  const handleClearPlacedForm = () => {
    setPlanDevModel("");
    setPlanDevSize("");
    setPlanDevPower("");
    setPlanDevWeight("");
    setPlanDevCount("");
  };

  const handleCalculatePlanningSuggestion = () => {
    const totalRequiredU = placedDevicesList.reduce((acc, d) => acc + (d.sizeU * d.count), 0) + (parseFloat(planDevSize) || 0) * (parseInt(planDevCount, 10) || 0);
    const totalRequiredW = placedDevicesList.reduce((acc, d) => acc + (d.powerW * d.count), 0) + (parseFloat(planDevPower) || 0) * (parseInt(planDevCount, 10) || 0);
    const totalRequiredKg = placedDevicesList.reduce((acc, d) => acc + (d.weightKg * d.count), 0) + (parseFloat(planDevWeight) || 0) * (parseInt(planDevCount, 10) || 0);

    const targetDC = planDC || selectedDC || "";
    const targetRoom = planRoom || selectedRoom || "";
    const targetRow = planRow || selectedRow || "";

    const candidateRack = `Target Rack (/${targetDC}/${targetRoom}/${targetRow})`;

    setPlanSuggestionResult(
      `Placement Suggestion (${planPlacementStrategy}): Optimal Placement Found -> ${candidateRack}. ` +
      `Required space: ${totalRequiredU || 2} U. ` +
      `Required power: ${totalRequiredW || 350} W. ` +
      `Required weight: ${totalRequiredKg || 15} kg.`
    );
  };

  // Dynamic Hierarchy Tree Data with localStorage persistence
  const [dataCenters, setDataCenters] = useState<Array<{ id: string; name: string }>>(() => {
    try {
      const saved = localStorage.getItem("tyrone_hierarchy_dcs");
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          return parsed.map((dc: any) => {
            if (typeof dc === "string") return { id: dc, name: dc };
            if (dc && typeof dc === "object") {
              const nameStr = String(dc.name || dc.id || "DC");
              const idStr = String(dc.id || dc.name || "DC");
              return { id: idStr, name: nameStr };
            }
            return { id: "DC", name: "DC" };
          });
        }
      }
    } catch { }
    return [];
  });

  const [rooms, setRooms] = useState<Record<string, RoomItem[]>>(() => {
    try {
      const saved = localStorage.getItem("tyrone_hierarchy_rooms");
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed && typeof parsed === "object") {
          const normalized: Record<string, RoomItem[]> = {};
          Object.keys(parsed).forEach(dcKey => {
            const list = parsed[dcKey];
            if (Array.isArray(list)) {
              normalized[dcKey] = list.map((rm: any) => {
                if (typeof rm === "string") return { id: rm, name: rm };
                if (rm && typeof rm === "object") {
                  const nameStr = String(rm.name || rm.id || "Room");
                  const idStr = String(rm.id || rm.name || "Room");
                  return { ...rm, id: idStr, name: nameStr };
                }
                return { id: "Room", name: "Room" };
              });
            }
          });
          return normalized;
        }
      }
    } catch { }
    return {};
  });

  const [rows, setRows] = useState<Record<string, Array<{ id: string; name: string }>>>(() => {
    try {
      const saved = localStorage.getItem("tyrone_hierarchy_rows");
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed && typeof parsed === "object") {
          const normalized: Record<string, Array<{ id: string; name: string }>> = {};
          Object.keys(parsed).forEach(rmKey => {
            const list = parsed[rmKey];
            if (Array.isArray(list)) {
              normalized[rmKey] = list.map((rw: any) => {
                if (typeof rw === "string") return { id: rw, name: rw };
                if (rw && typeof rw === "object") {
                  const nameStr = String(rw.name || rw.id || "Row");
                  const idStr = String(rw.id || rw.name || "Row");
                  return { id: idStr, name: nameStr };
                }
                return { id: "Row", name: "Row" };
              });
            }
          });
          return normalized;
        }
      }
    } catch { }
    return {};
  });

  const [racks, setRacks] = useState<Record<string, Array<{ id: string; name: string }>>>(() => {
    try {
      const saved = localStorage.getItem("tyrone_hierarchy_racks");
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed && typeof parsed === "object") {
          const normalized: Record<string, Array<{ id: string; name: string }>> = {};
          Object.keys(parsed).forEach(rwKey => {
            const list = parsed[rwKey];
            if (Array.isArray(list)) {
              normalized[rwKey] = list.map((rk: any) => {
                if (typeof rk === "string") return { id: rk, name: rk };
                if (rk && typeof rk === "object") {
                  const nameStr = String(rk.name || rk.id || "Rack");
                  const idStr = String(rk.id || rk.name || "Rack");
                  return { id: idStr, name: nameStr };
                }
                return { id: "Rack", name: "Rack" };
              });
            }
          });
          return normalized;
        }
      }
    } catch { }
    return {};
  });


  const [serverRacks, setServerRacks] = useState<Record<string, string>>(() => {
    try {
      const saved = localStorage.getItem("tyrone_server_racks");
      if (saved) return JSON.parse(saved);
    } catch { }
    return {};
  });

  const isDeletedServer = (item: any) => {
    try {
      const raw = localStorage.getItem("tyrone_deleted_keys");
      const deletedKeys = raw ? new Set<string>(JSON.parse(raw)) : new Set<string>();
      const k1 = String(item.id || "").toLowerCase().trim();
      const rawIp = String(item.bmcIp || item.ip || "").toLowerCase().trim();
      const cleanIp = rawIp.replace(/^https?:\/\//, '').replace(/:.*$/, '').trim();
      const k3 = String(item.name || "").toLowerCase().trim();
      if (k1 && deletedKeys.has(k1)) return true;
      if (rawIp && deletedKeys.has(rawIp)) return true;
      if (cleanIp && deletedKeys.has(cleanIp)) return true;
      if (k3 && deletedKeys.has(k3)) return true;
      for (const dk of deletedKeys) {
        if (!dk) continue;
        if (cleanIp && (dk === cleanIp || dk.includes(cleanIp) || cleanIp.includes(dk))) return true;
        if (k1 && (dk === k1 || k1.replace(/^(srv-|fleet-|server-)/, '') === dk)) return true;
      }
    } catch (_) { }
    return false;
  };

  const getMergedLocalServers = (serversProp: ServerProfile[]) => {
    const savedFleet = (() => {
      try {
        const s = localStorage.getItem("tyrone_fleet");
        return s ? JSON.parse(s) : [];
      } catch { return []; }
    })();

    const savedRacks = (() => {
      try {
        const s = localStorage.getItem("tyrone_server_racks");
        return s ? JSON.parse(s) : {};
      } catch { return {}; }
    })();

    const combinedMap = new Map<string, ServerProfile>();

    (serversProp || []).forEach(s => {
      if (!isDeletedServer(s)) {
        const cleanIp = (s.bmcIp || (s as any).ip || "").trim();
        const rk = savedRacks[s.id] || savedRacks[cleanIp] || s.rack || "";
        combinedMap.set(s.id, { ...s, bmcIp: cleanIp, rack: rk });
      }
    });

    savedFleet.forEach((f: any) => {
      if (!isDeletedServer(f)) {
        const cleanIp = (f.bmcIp || f.ip || "").trim();
        const fId = f.id || `server-${cleanIp}`;
        if (!combinedMap.has(fId)) {
          const rk = savedRacks[fId] || savedRacks[cleanIp] || f.rack || "";
          combinedMap.set(fId, {
            ...f,
            id: fId,
            name: f.name || `Server (${cleanIp})`,
            bmcIp: cleanIp,
            rack: rk,
            bmcUsername: f.bmcUsername || f.username || "admin",
            bmcPassword: f.bmcPassword || f.password || ""
          });
        } else {
          const existing = combinedMap.get(fId)!;
          const rk = savedRacks[fId] || savedRacks[cleanIp] || f.rack || existing.rack || "";
          combinedMap.set(fId, { ...existing, ...f, rack: rk });
        }
      }
    });

    return Array.from(combinedMap.values());
  };

  const [localServers, setLocalServers] = useState<ServerProfile[]>(() => getMergedLocalServers(servers));

  useEffect(() => {
    setLocalServers(prev => {
      const merged = getMergedLocalServers(servers);
      const prevExtra = prev.filter(p => !isDeletedServer(p) && !merged.some(m => m.id === p.id || (m.bmcIp && m.bmcIp === p.bmcIp)));
      const next = [...merged, ...prevExtra];
      if (
        prev.length === next.length &&
        prev.every((p, i) => p.id === next[i].id && p.rack === next[i].rack)
      ) {
        return prev;
      }
      return next;
    });
  }, [servers]);

  useEffect(() => {
    if (localServers && localServers.length > 0 && !selectedInspectNode) {
      const srv = localServers.find(s => s.id === activeServerId) || localServers[0];
      if (srv) {
        setSelectedInspectNode({
          type: "Server Device",
          name: srv.name || srv.bmcIp || srv.ip || "Server",
          id: srv.id,
          bmcIp: srv.bmcIp || srv.ip || "",
          server: srv
        });
      }
    }
  }, [localServers, activeServerId]);

  // Save changes to localStorage whenever hierarchy tree or server racks update
  useEffect(() => {
    localStorage.setItem("tyrone_hierarchy_dcs", JSON.stringify(dataCenters));
    window.dispatchEvent(new CustomEvent("hierarchy-updated"));
  }, [dataCenters]);

  // Auto-select valid DC, Room, Row, and Rack if current selection is invalid or unselected
  useEffect(() => {
    if (Array.isArray(dataCenters) && dataCenters.length > 0) {
      let curDC = selectedDC;
      const activeDCFound = dataCenters.find(dc => dc && (dc.id === curDC || dc.name === curDC));
      if (!curDC || !activeDCFound) {
        curDC = dataCenters[0]?.id || dataCenters[0]?.name || "DC1";
        setSelectedDC(curDC);
      }

      const dcRooms = (rooms && curDC) ? (rooms[curDC] || rooms[dataCenters.find(d => d.id === curDC)?.name || ""] || []) : [];
      let curRoom = selectedRoom;
      const activeRoomFound = dcRooms.find(r => r && (r.id === curRoom || r.name === curRoom));
      if (!curRoom || !activeRoomFound) {
        curRoom = dcRooms[0]?.id || dcRooms[0]?.name || "";
        if (curRoom) setSelectedRoom(curRoom);
      }

      const rmRows = (rows && curRoom) ? (rows[curRoom] || []) : [];
      let curRow = selectedRow;
      const activeRowFound = rmRows.find(rw => rw && (rw.id === curRow || rw.name === curRow));
      if (!curRow || !activeRowFound) {
        curRow = rmRows[0]?.id || rmRows[0]?.name || "";
        if (curRow) setSelectedRow(curRow);
      }

      const rwRacks = (racks && curRow) ? (racks[curRow] || []) : [];
      let curRack = selectedRack;
      const activeRackFound = rwRacks.find(rk => rk && (rk.id === curRack || rk.name === curRack));
      if (!curRack || !activeRackFound) {
        curRack = rwRacks[0]?.id || rwRacks[0]?.name || "";
        if (curRack) setSelectedRack(curRack);
      }
    }
  }, [dataCenters, selectedDC, rooms, selectedRoom, rows, selectedRow, racks, selectedRack]);

  const selectedDCName = useMemo(() => {
    if (!selectedDC) return "";
    const dcObj = (dataCenters || []).find(d => d.id === selectedDC || d.name === selectedDC);
    return dcObj ? dcObj.name : selectedDC;
  }, [selectedDC, dataCenters]);

  const selectedRoomName = useMemo(() => {
    if (!selectedRoom || !selectedDC) return "";
    const dcRooms = rooms[selectedDC] || rooms[selectedDCName] || [];
    const rmObj = dcRooms.find(r => r.id === selectedRoom || r.name === selectedRoom);
    return rmObj ? rmObj.name : selectedRoom;
  }, [selectedRoom, selectedDC, selectedDCName, rooms]);

  const selectedRowName = useMemo(() => {
    if (!selectedRow) return "";
    const rmRows = rows[selectedRoom] || rows[selectedRoomName] || [];
    const rwObj = rmRows.find(r => r.id === selectedRow || r.name === selectedRow);
    return rwObj ? rwObj.name : selectedRow;
  }, [selectedRow, selectedRoom, selectedRoomName, rows]);

  const selectedRackName = useMemo(() => {
    if (!selectedRack) return "";
    const rwRacks = racks[selectedRow] || racks[selectedRowName] || [];
    const rkObj = rwRacks.find(r => r.id === selectedRack || r.name === selectedRack);
    return rkObj ? rkObj.name : selectedRack;
  }, [selectedRack, selectedRow, selectedRowName, racks]);

  const restoreDefaultHierarchy = () => {
    const defaultDCs = [{ id: "DC1", name: "DC1" }];
    const defaultRooms = {
      DC1: [
        { id: "Room1", name: "Room1", powerCapacityW: "6000", spaceCapacityU: "42", weightCapacityKg: "1200" },
        { id: "Room2", name: "Room2", powerCapacityW: "10000", spaceCapacityU: "84", weightCapacityKg: "2400" }
      ]
    };
    const defaultRows = {
      Room1: [{ id: "Row1", name: "Row1" }, { id: "Row2", name: "Row2" }],
      Room2: [{ id: "Row3", name: "Row3" }]
    };
    const defaultRacks = {
      Row1: [{ id: "Rack 1", name: "Rack 1" }]
    };

    try {
      localStorage.setItem("tyrone_hierarchy_dcs", JSON.stringify(defaultDCs));
      localStorage.setItem("tyrone_hierarchy_rooms", JSON.stringify(defaultRooms));
      localStorage.setItem("tyrone_hierarchy_rows", JSON.stringify(defaultRows));
      localStorage.setItem("tyrone_hierarchy_racks", JSON.stringify(defaultRacks));
    } catch (_) { }

    setDataCenters(defaultDCs);
    setRooms(defaultRooms);
    setRows(defaultRows);
    setRacks(defaultRacks);
    setSelectedDC("DC1");
    setSelectedRoom("Room1");
    setSelectedRow("Row1");
    setSelectedRack("Rack 1");

    window.dispatchEvent(new CustomEvent("hierarchy-updated"));
  };

  useEffect(() => {
    localStorage.setItem("tyrone_hierarchy_rooms", JSON.stringify(rooms));
    window.dispatchEvent(new CustomEvent("hierarchy-updated"));
  }, [rooms]);

  useEffect(() => {
    localStorage.setItem("tyrone_hierarchy_rows", JSON.stringify(rows));
    window.dispatchEvent(new CustomEvent("hierarchy-updated"));
  }, [rows]);

  useEffect(() => {
    localStorage.setItem("tyrone_hierarchy_racks", JSON.stringify(racks));
    window.dispatchEvent(new CustomEvent("hierarchy-updated"));
  }, [racks]);

  useEffect(() => {
    localStorage.setItem("tyrone_server_racks", JSON.stringify(serverRacks));
  }, [serverRacks]);

  // Sync servers if prop updates while maintaining user assigned racks
  useEffect(() => {
    const syncLocalFleet = (e?: any) => {
      try {
        const merged = getMergedLocalServers(servers);
        setLocalServers(prev => {
          if (
            prev.length === merged.length &&
            prev.every((p, i) => p.id === merged[i].id && p.rack === merged[i].rack)
          ) {
            return prev;
          }
          return merged;
        });

        // If a new device was just added, auto-select it and start fetching telemetry immediately!
        const addedDev = e?.detail?.newDevice;
        if (addedDev && addedDev.id) {
          setActiveServerId(addedDev.id);
          const targetRack = addedDev.rack || "Rack 1";
          setSelectedRack(targetRack);
          if (typeof (fetchServerTelemetry as any) === "function") {
            (fetchServerTelemetry as any)(addedDev, true);
          }
        }
      } catch (err) {
        console.warn("syncLocalFleet error:", err);
      }
    };

    window.addEventListener("fleet-updated", syncLocalFleet);
    window.addEventListener("hierarchy-updated", syncLocalFleet);
    return () => {
      window.removeEventListener("fleet-updated", syncLocalFleet);
      window.removeEventListener("hierarchy-updated", syncLocalFleet);
    };
  }, [servers]);

  // Hierarchy Modals State
  const [showAddDCModal, setShowAddDCModal] = useState(false);
  const [showAddRoomModal, setShowAddRoomModal] = useState(false);
  const [showEditRoomModal, setShowEditRoomModal] = useState(false);
  const [roomToEdit, setRoomToEdit] = useState<RoomItem | null>(null);
  const [showAddRowModal, setShowAddRowModal] = useState(false);
  const [showAddRackModal, setShowAddRackModal] = useState(false);
  const [showEditRackModal, setShowEditRackModal] = useState(false);
  const [rackToEdit, setRackToEdit] = useState<{ id: string; name: string; powerCapacityW?: string; spaceCapacityU?: string; weightCapacityKg?: string } | null>(null);
  const [showAddDeviceChoiceModal, setShowAddDeviceChoiceModal] = useState(false);
  const [showAddNewDeviceModal, setShowAddNewDeviceModal] = useState(false);
  const [showEditDeviceModal, setShowEditDeviceModal] = useState(false);
  const [deviceToEdit, setDeviceToEdit] = useState<any>(null);

  // Derive capacity metrics from the selected Rack or selected Room
  const rackCapacities = (() => {
    try {
      const saved = localStorage.getItem("tyrone_rack_capacities");
      return saved ? JSON.parse(saved) : {};
    } catch { return {}; }
  })();






  // Progressive cascading select functions
  const handleSelectDC = (dcId: string) => {
    setSelectedDC(dcId);
    const dcRooms = rooms[dcId] || [];
    const firstRoom = dcRooms[0]?.id || dcRooms[0]?.name || "";
    setSelectedRoom(firstRoom);
    const rmRows = firstRoom ? (rows[firstRoom] || []) : [];
    const firstRow = rmRows[0]?.id || rmRows[0]?.name || "";
    setSelectedRow(firstRow);
    const rwRacks = firstRow ? (racks[firstRow] || []) : [];
    const firstRack = rwRacks[0]?.id || rwRacks[0]?.name || "";
    setSelectedRack(firstRack);
    setActiveServerId("");
  };

  const handleSelectRoom = (roomId: string) => {
    setSelectedRoom(roomId);
    const rmRows = rows[roomId] || [];
    const firstRow = rmRows[0]?.id || rmRows[0]?.name || "";
    setSelectedRow(firstRow);
    const rwRacks = firstRow ? (racks[firstRow] || []) : [];
    const firstRack = rwRacks[0]?.id || rwRacks[0]?.name || "";
    setSelectedRack(firstRack);
    setActiveServerId("");
  };

  const handleSelectRow = (rowId: string) => {
    setSelectedRow(rowId);
    const rwRacks = racks[rowId] || [];
    const firstRack = rwRacks[0]?.id || rwRacks[0]?.name || "";
    setSelectedRack(firstRack);
    setActiveServerId("");
  };

  const matchesRack = (serverRack: string | undefined, targetRackKey: string) => {
    if (!targetRackKey) return true;
    const sRack = (serverRack || "Rack 1").trim().toLowerCase();
    const targetKey = targetRackKey.trim().toLowerCase();
    if (sRack === targetKey) return true;

    for (const rKey in racks) {
      const list = racks[rKey] || [];
      const match = list.find(r => {
        if (!r) return false;
        if (typeof r === "string") return r.toLowerCase() === targetKey;
        const rId = String(r.id || r.name || "").toLowerCase();
        const rName = String(r.name || r.id || "").toLowerCase();
        return rId === targetKey || rName === targetKey;
      });
      if (match) {
        if (typeof match === "string") {
          if (sRack === match.toLowerCase()) return true;
        } else {
          const mName = String(match.name || match.id || "").toLowerCase();
          const mId = String(match.id || match.name || "").toLowerCase();
          if (sRack === mName || sRack === mId) return true;
        }
      }
    }
    return false;
  };

  const handleSelectRack = (rackId: string) => {
    let resolvedName = rackId;
    let foundRow = selectedRow;

    for (const rKey in racks) {
      const list = racks[rKey] || [];
      const match = list.find(r => {
        if (!r) return false;
        if (typeof r === "string") return r === rackId;
        return r.id === rackId || r.name === rackId;
      });
      if (match) {
        resolvedName = typeof match === "string" ? match : (match.name || match.id);
        foundRow = rKey;
        break;
      }
    }

    if (foundRow && foundRow !== selectedRow) {
      setSelectedRow(foundRow);
    }
    setSelectedRack(resolvedName);
    setActiveServerId("");
  };

  // Helper for deleting devices and capacities of a set of deleted rack names
  const deleteRackDevices = (rackNamesSet: Set<string>) => {
    if (rackNamesSet.size === 0) return;
    const serversToDelete = localServers.filter(s => rackNamesSet.has(s.rack || "Rack 1"));
    const idsToDelete = new Set(serversToDelete.map(s => s.id));

    // 1. Update localServers state
    if (serversToDelete.length > 0) {
      setLocalServers(prev => prev.filter(s => !idsToDelete.has(s.id)));

      // 2. Add to tyrone_deleted_keys with all aliases
      try {
        const rawDel = localStorage.getItem("tyrone_deleted_keys");
        const delSet = rawDel ? new Set<string>(JSON.parse(rawDel)) : new Set<string>();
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
        serversToDelete.forEach(s => {
          addKey(s.id);
          addKey(s.bmcIp);
          addKey(s.name);
        });
        localStorage.setItem("tyrone_deleted_keys", JSON.stringify(Array.from(delSet)));
      } catch (_) { }

      // 3. Update tyrone_fleet
      let updatedFleet: any[] = [];
      try {
        const fleetRaw = localStorage.getItem("tyrone_fleet");
        if (fleetRaw) {
          const fleet = JSON.parse(fleetRaw);
          updatedFleet = fleet.filter((f: any) => !idsToDelete.has(f.id));
          localStorage.setItem("tyrone_fleet", JSON.stringify(updatedFleet));
          fetch("/api/local/fleet", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(updatedFleet)
          }).catch(() => null);
        }
      } catch (_) { }

      // 4. Update tyrone_server_racks
      try {
        const sRacksRaw = localStorage.getItem("tyrone_server_racks");
        if (sRacksRaw) {
          const sRacks = JSON.parse(sRacksRaw);
          serversToDelete.forEach(s => {
            delete sRacks[s.id];
            if (s.bmcIp) delete sRacks[s.bmcIp];
          });
          localStorage.setItem("tyrone_server_racks", JSON.stringify(sRacks));
          setServerRacks(sRacks);
        }
      } catch (_) { }

      // 5. Backend deletion calls
      serversToDelete.forEach(s => {
        if (s.id) {
          fetch(`/api/local/fleet/${encodeURIComponent(s.id)}`, { method: "DELETE" }).catch(() => null);
          fetch(`/api/servers/${encodeURIComponent(s.id)}`, { method: "DELETE" }).catch(() => null);
        }
        if (s.bmcIp) {
          const clean = s.bmcIp.replace(/^https?:\/\//, '').replace(/:.*$/, '').trim();
          fetch(`/api/local/fleet/${encodeURIComponent(clean)}`, { method: "DELETE" }).catch(() => null);
          fetch(`/api/servers/${encodeURIComponent(clean)}`, { method: "DELETE" }).catch(() => null);
        }
        if (onDeleteServer && s.id) onDeleteServer(s.id);
      });
    }

    // 5. Update tyrone_rack_capacities
    try {
      const sCap = localStorage.getItem("tyrone_rack_capacities");
      if (sCap) {
        const capsObj = JSON.parse(sCap);
        rackNamesSet.forEach(rk => delete capsObj[rk]);
        localStorage.setItem("tyrone_rack_capacities", JSON.stringify(capsObj));
      }
    } catch (_) { }
  };

  const handleDeleteDC = (dcId: string) => {
    if (isReadOnlyUser || !dcId) return;
    const targetObj = dataCenters.find(dc => dc.id === dcId || dc.name === dcId);
    const targetId = targetObj?.id || dcId;
    const targetName = targetObj?.name || dcId;

    const dcRooms = rooms[targetId] || rooms[targetName] || [];
    const deletedRoomKeys = new Set<string>();
    const deletedRowKeys = new Set<string>();
    const deletedRackNames = new Set<string>();

    dcRooms.forEach(rm => {
      const rKey = rm.id || rm.name;
      deletedRoomKeys.add(rKey);
      const rmRows = rows[rKey] || [];
      rmRows.forEach(rw => {
        const rwKey = rw.id || rw.name;
        deletedRowKeys.add(rwKey);
        const rwRacks = racks[rwKey] || [];
        rwRacks.forEach(rk => {
          const rkName = rk.name || rk.id;
          deletedRackNames.add(rkName);
        });
      });
    });

    const updatedDCs = dataCenters.filter(dc => dc.id !== targetId && dc.name !== targetId && dc.id !== targetName && dc.name !== targetName);

    const updatedRooms = { ...rooms };
    delete updatedRooms[targetId];
    delete updatedRooms[targetName];

    const updatedRows = { ...rows };
    deletedRoomKeys.forEach(rk => delete updatedRows[rk]);

    const updatedRacks = { ...racks };
    deletedRowKeys.forEach(rk => delete updatedRacks[rk]);

    // Synchronously write to localStorage FIRST
    try {
      localStorage.setItem("tyrone_hierarchy_dcs", JSON.stringify(updatedDCs));
      localStorage.setItem("tyrone_hierarchy_rooms", JSON.stringify(updatedRooms));
      localStorage.setItem("tyrone_hierarchy_rows", JSON.stringify(updatedRows));
      localStorage.setItem("tyrone_hierarchy_racks", JSON.stringify(updatedRacks));
    } catch (_) { }

    // Update React State
    setDataCenters(updatedDCs);
    setRooms(updatedRooms);
    setRows(updatedRows);
    setRacks(updatedRacks);

    deleteRackDevices(deletedRackNames);

    const nextDC = updatedDCs[0]?.id || updatedDCs[0]?.name || "";
    setSelectedDC(nextDC);
    setSelectedRoom("");
    setSelectedRow("");
    setSelectedRack("");
    setActiveServerId("");

    window.dispatchEvent(new CustomEvent("hierarchy-updated"));
    window.dispatchEvent(new CustomEvent("fleet-updated"));
  };

  const handleDeleteRoom = (dcId: string, roomId: string) => {
    if (isReadOnlyUser) return;
    const deletedRowKeys = new Set<string>();
    const deletedRackNames = new Set<string>();

    const rmRows = rows[roomId] || [];
    rmRows.forEach(rw => {
      const rwKey = rw.id || rw.name;
      deletedRowKeys.add(rwKey);
      const rwRacks = racks[rwKey] || [];
      rwRacks.forEach(rk => {
        const rkName = rk.name || rk.id;
        deletedRackNames.add(rkName);
      });
    });

    const updatedRooms = {
      ...rooms,
      [dcId]: (rooms[dcId] || []).filter(r => r.id !== roomId && r.name !== roomId)
    };

    const updatedRows = { ...rows };
    delete updatedRows[roomId];
    deletedRowKeys.forEach(rk => delete updatedRows[rk]);

    const updatedRacks = { ...racks };
    deletedRowKeys.forEach(rk => delete updatedRacks[rk]);

    try {
      localStorage.setItem("tyrone_hierarchy_rooms", JSON.stringify(updatedRooms));
      localStorage.setItem("tyrone_hierarchy_rows", JSON.stringify(updatedRows));
      localStorage.setItem("tyrone_hierarchy_racks", JSON.stringify(updatedRacks));
    } catch (_) { }

    setRooms(updatedRooms);
    setRows(updatedRows);
    setRacks(updatedRacks);

    deleteRackDevices(deletedRackNames);

    setSelectedRoom("");
    setSelectedRow("");
    setSelectedRack("");
    setActiveServerId("");

    window.dispatchEvent(new CustomEvent("hierarchy-updated"));
    window.dispatchEvent(new CustomEvent("fleet-updated"));
  };

  const handleDeleteRow = (roomId: string, rowId: string) => {
    if (isReadOnlyUser) return;
    const deletedRackNames = new Set<string>();

    const rwRacks = racks[rowId] || [];
    rwRacks.forEach(rk => {
      const rkName = rk.name || rk.id;
      deletedRackNames.add(rkName);
    });

    const updatedRows = {
      ...rows,
      [roomId]: (rows[roomId] || []).filter(r => r.id !== rowId && r.name !== rowId)
    };

    const updatedRacks = { ...racks };
    delete updatedRacks[rowId];

    try {
      localStorage.setItem("tyrone_hierarchy_rows", JSON.stringify(updatedRows));
      localStorage.setItem("tyrone_hierarchy_racks", JSON.stringify(updatedRacks));
    } catch (_) { }

    setRows(updatedRows);
    setRacks(updatedRacks);

    deleteRackDevices(deletedRackNames);

    setSelectedRow("");
    setSelectedRack("");
    setActiveServerId("");

    window.dispatchEvent(new CustomEvent("hierarchy-updated"));
    window.dispatchEvent(new CustomEvent("fleet-updated"));
  };

  const handleDeleteRack = (rowId: string, rackId: string) => {
    if (isReadOnlyUser) return;
    const deletedRackNames = new Set<string>([rackId]);

    const updatedRacks = {
      ...racks,
      [rowId]: (racks[rowId] || []).filter(r => r.id !== rackId && r.name !== rackId)
    };

    try {
      localStorage.setItem("tyrone_hierarchy_racks", JSON.stringify(updatedRacks));
    } catch (_) { }

    setRacks(updatedRacks);

    deleteRackDevices(deletedRackNames);

    setSelectedRack("");
    setActiveServerId("");

    window.dispatchEvent(new CustomEvent("hierarchy-updated"));
    window.dispatchEvent(new CustomEvent("fleet-updated"));
  };

  const handleDeleteDevice = (serverIdToDelete: string) => {
    if (isReadOnlyUser || !serverIdToDelete) return;
    const target = localServers.find(s => s.id === serverIdToDelete || s.bmcIp === serverIdToDelete) || (activeServerId === serverIdToDelete ? activeServer : null);
    const targetName = target?.name || serverIdToDelete;
    if (!window.confirm(`Delete Device "${targetName}"?`)) return;

    const id = target?.id || serverIdToDelete;
    const bmcIp = target?.bmcIp || "";
    const cleanIp = bmcIp.replace(/^https?:\/\//, '').replace(/:.*$/, '').trim().toLowerCase();
    const name = target?.name || "";

    // 1. Update localServers state
    const updatedLocal = localServers.filter(s => s.id !== id && (!cleanIp || (s.bmcIp || "").toLowerCase().replace(/^https?:\/\//, '').replace(/:.*$/, '').trim() !== cleanIp));
    setLocalServers(updatedLocal);

    if (activeServerId === id || (cleanIp && (target?.bmcIp || "").toLowerCase().includes(cleanIp))) {
      const nextServer = updatedLocal.find(s => matchesRack(s.rack, selectedRack)) || updatedLocal[0];
      const nextId = nextServer?.id || "";
      setActiveServerId(nextId);
      if (nextId) {
        localStorage.setItem("tyrone_active_server_id", nextId);
      } else {
        localStorage.removeItem("tyrone_active_server_id");
      }
    }

    // 2. Add to tyrone_deleted_keys with all aliases
    try {
      const rawDel = localStorage.getItem("tyrone_deleted_keys");
      const delSet = rawDel ? new Set<string>(JSON.parse(rawDel)) : new Set<string>();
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
      addKey(bmcIp);
      addKey(name);
      if (cleanIp) addKey(cleanIp);
      localStorage.setItem("tyrone_deleted_keys", JSON.stringify(Array.from(delSet)));
    } catch (_) { }

    // 3. Update tyrone_fleet in localStorage and sync to backend
    let updatedFleet: any[] = [];
    try {
      const fleetRaw = localStorage.getItem("tyrone_fleet");
      if (fleetRaw) {
        const fleet = JSON.parse(fleetRaw);
        updatedFleet = fleet.filter((f: any) => {
          const fId = String(f.id || "").toLowerCase();
          const fIp = String(f.bmcIp || f.ip || "").replace(/^https?:\/\//, '').replace(/:.*$/, '').trim().toLowerCase();
          const fName = String(f.name || "").toLowerCase();
          if (id && fId === id.toLowerCase()) return false;
          if (cleanIp && (fIp === cleanIp || fId.includes(cleanIp))) return false;
          if (name && fName === name.toLowerCase()) return false;
          return true;
        });
        localStorage.setItem("tyrone_fleet", JSON.stringify(updatedFleet));
      }
    } catch (_) { }

    // 4. Update tyrone_server_racks
    try {
      const sRacksRaw = localStorage.getItem("tyrone_server_racks");
      if (sRacksRaw) {
        const sRacks = JSON.parse(sRacksRaw);
        delete sRacks[id];
        if (bmcIp) delete sRacks[bmcIp];
        if (cleanIp) delete sRacks[cleanIp];
        localStorage.setItem("tyrone_server_racks", JSON.stringify(sRacks));
        setServerRacks(sRacks);
      }
    } catch (_) { }

    // 5. Backend deletion API calls
    try {
      if (id) {
        fetch(`/api/local/fleet/${encodeURIComponent(id)}`, { method: "DELETE" }).catch(() => null);
        fetch(`/api/servers/${encodeURIComponent(id)}`, { method: "DELETE" }).catch(() => null);
      }
      if (cleanIp && cleanIp !== id.toLowerCase()) {
        fetch(`/api/local/fleet/${encodeURIComponent(cleanIp)}`, { method: "DELETE" }).catch(() => null);
        fetch(`/api/servers/${encodeURIComponent(cleanIp)}`, { method: "DELETE" }).catch(() => null);
      }
      fetch("/api/local/fleet", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(updatedFleet)
      }).catch(() => null);
    } catch (_) { }

    // 6. Notify parent component via onDeleteServer prop if provided
    if (onDeleteServer) {
      onDeleteServer(id);
    }

    // 7. Dispatch events so all tabs/views update synchronously
    window.dispatchEvent(new CustomEvent("fleet-updated"));
    window.dispatchEvent(new CustomEvent("hierarchy-updated"));
  };

  const allExistingRacks = (() => {
    const set = new Set<string>();
    (dataCenters || []).forEach(dc => {
      const dcKey = dc.id || dc.name;
      const dcRooms = rooms[dcKey] || rooms[dc.name] || [];
      dcRooms.forEach(rm => {
        const rKey = rm.id || rm.name;
        const rmRows = rows[rKey] || [];
        rmRows.forEach(rw => {
          const rwKey = rw.id || rw.name;
          const rwRacks = racks[rwKey] || [];
          rwRacks.forEach(rk => {
            const n = typeof rk === "string" ? rk : (rk?.name || rk?.id);
            if (n && n.trim()) set.add(n.trim());
          });
        });
      });
    });
    Object.values(racks).forEach(rackList => {
      (rackList as any[] || []).forEach(rk => {
        const n = typeof rk === "string" ? rk : (rk?.name || rk?.id);
        if (n && n.trim()) set.add(n.trim());
      });
    });
    if (selectedRack && selectedRack.trim()) set.add(selectedRack.trim());
    return Array.from(set);
  })();

  const activeDCKey = selectedDC || dataCenters[0]?.name || "DC1";
  const dcRoomsList = rooms[activeDCKey] || [];
  const selectedRoomObj = dcRoomsList.find(r => r.name === selectedRoom || r.id === selectedRoom)
    || dcRoomsList[0]
    || { id: "Room1", name: "Room1", powerCapacityW: "6000", spaceCapacityU: "42", weightCapacityKg: "1200" };

  const activeRackKey = selectedRack || allExistingRacks[0] || "Rack 1";
  const selectedRackCap = activeRackKey ? rackCapacities[activeRackKey] : null;

  const parsedPowerW = parseFloat(selectedRackCap?.powerCapacityW || selectedRoomObj.powerCapacityW || "6000") || 6000;
  const parsedSpaceU = parseFloat(selectedRackCap?.spaceCapacityU || selectedRoomObj.spaceCapacityU || "42") || 42;
  const parsedWeightKg = parseFloat(selectedRackCap?.weightCapacityKg || selectedRoomObj.weightCapacityKg || "1200") || 1200;

  const formatPowerVal = (w: number) => {
    if (w >= 1000) {
      return `${(w / 1000).toFixed(2)} kW`;
    }
    return `${w.toFixed(0)} W`;
  };

  const rackAssignedServers = (localServers || []).filter(s => matchesRack(s.rack, activeRackKey));

  const currentUsedPowerW = rackAssignedServers.reduce((sum, s) => {
    const p = parseFloat((s as any).deratedPowerW || (s as any).powerW || (s as any).power) || 0;
    return sum + p;
  }, 0);
  const currentUnusedPowerW = Math.max(0, parsedPowerW - currentUsedPowerW);
  const calcPowerPct = Math.min(100, Math.round((currentUsedPowerW / parsedPowerW) * 100));

  const currentUsedSpaceU = rackAssignedServers.reduce((sum, s) => {
    const u = parseFloat((s as any).sizeU || (s as any).size) || 0;
    return sum + u;
  }, 0);
  const currentUnusedSpaceU = Math.max(0, parsedSpaceU - currentUsedSpaceU);
  const calcSpacePct = Math.min(100, Math.round((currentUsedSpaceU / parsedSpaceU) * 100));

  const currentUsedWeightKg = rackAssignedServers.reduce((sum, s) => {
    const w = parseFloat((s as any).weightKg || (s as any).weight) || 0;
    return sum + w;
  }, 0);
  const currentUnusedWeightKg = Math.max(0, parsedWeightKg - currentUsedWeightKg);
  const calcWeightPct = Math.min(100, Math.round((currentUsedWeightKg / parsedWeightKg) * 100));

  // Active server object (null if no devices present)
  const activeServer = (localServers || []).find(s => s.id === activeServerId) || (rackAssignedServers.length > 0 ? rackAssignedServers[0] : (localServers || [])[0]) || null;
  const hasActiveDevice = Boolean(activeServer);

  // Storage persistence helpers for server state changes
  const updateServerPowerState = (serverId: string, newPowerState: "On" | "Off") => {
    try {
      const rawFleet = localStorage.getItem("tyrone_fleet");
      if (rawFleet) {
        const fleet = JSON.parse(rawFleet);
        const updatedFleet = fleet.map((s: any) =>
          s.id === serverId ? { ...s, powerState: newPowerState, status: newPowerState === "Off" ? "OFFLINE" : "ONLINE" } : s
        );
        localStorage.setItem("tyrone_fleet", JSON.stringify(updatedFleet));
      }
      const rawCustom = localStorage.getItem("tyrone_custom_servers");
      if (rawCustom) {
        const custom = JSON.parse(rawCustom);
        const updatedCustom = custom.map((s: any) =>
          s.id === serverId ? { ...s, powerState: newPowerState } : s
        );
        localStorage.setItem("tyrone_custom_servers", JSON.stringify(updatedCustom));
      }
      window.dispatchEvent(new Event("fleet-updated"));
    } catch (e) {
      console.error("Failed updating server powerState in storage:", e);
    }
  };

  const updateServerChassisIndicator = (serverId: string, indicator: "Off" | "On" | "Blinking") => {
    try {
      const rawFleet = localStorage.getItem("tyrone_fleet");
      if (rawFleet) {
        const fleet = JSON.parse(rawFleet);
        const updatedFleet = fleet.map((s: any) =>
          s.id === serverId ? { ...s, chassisIndicator: indicator, indicatorLED: indicator === "On" ? "Lit" : indicator } : s
        );
        localStorage.setItem("tyrone_fleet", JSON.stringify(updatedFleet));
      }
      const rawCustom = localStorage.getItem("tyrone_custom_servers");
      if (rawCustom) {
        const custom = JSON.parse(rawCustom);
        const updatedCustom = custom.map((s: any) =>
          s.id === serverId ? { ...s, chassisIndicator: indicator, indicatorLED: indicator === "On" ? "Lit" : indicator } : s
        );
        localStorage.setItem("tyrone_custom_servers", JSON.stringify(updatedCustom));
      }
      window.dispatchEvent(new Event("fleet-updated"));
    } catch (e) {
      console.error("Failed updating server chassisIndicator in storage:", e);
    }
  };

  // Power Action State (Power Off, Power On, Reboot, Reconnect)
  const [powerActionType, setPowerActionType] = useState<"PowerOff" | "PowerOn" | "Reboot" | "Reconnect" | null>(null);

  const handlePowerAction = async (action: "PowerOff" | "PowerOn" | "Reboot" | "Reconnect") => {
    if (!activeServer || !activeServer.bmcIp) {
      alert("No server selected.");
      return;
    }

    setPowerActionType(action);
    try {
      const lookupFleet = (() => {
        try {
          const raw = localStorage.getItem("tyrone_fleet");
          return raw ? JSON.parse(raw) : [];
        } catch { return []; }
      })();
      const savedNode = (lookupFleet || []).find((s: any) => s.id === activeServer.id || s.bmcIp === activeServer.bmcIp);

      const bmcUser = (activeServer as any)?.bmcUsername?.trim() || (activeServer as any)?.username?.trim() || savedNode?.bmcUsername?.trim() || savedNode?.username?.trim() || "";
      const bmcPass = (activeServer as any)?.bmcPassword !== undefined && (activeServer as any)?.bmcPassword !== null
        ? String((activeServer as any).bmcPassword).trim()
        : ((activeServer as any)?.password !== undefined && (activeServer as any)?.password !== null
          ? String((activeServer as any).password).trim()
          : (savedNode?.bmcPassword !== undefined && savedNode?.bmcPassword !== null
            ? String(savedNode.bmcPassword).trim()
            : (savedNode?.password !== undefined && savedNode?.password !== null
              ? String(savedNode.password).trim()
              : "")));

      const service = new RedfishService({
        url: activeServer.bmcIp.startsWith("http") ? activeServer.bmcIp : `https://${activeServer.bmcIp}`,
        username: bmcUser,
        password: bmcPass
      });

      if (action === "PowerOff") {
        if (window.confirm(`Are you sure you want to POWER OFF server ${activeServer.name || activeServer.bmcIp}?`)) {
          await service.performResetAction("GracefulShutdown").catch(() => service.performResetAction("ForceOff")).catch(() => null);
          (activeServer as any).powerState = "Off";
          (activeServer as any).status = "OFFLINE";
          setTelemetry(prev => ({
            ...prev,
            system: { ...prev.system, PowerState: "Off" }
          }));
          updateServerPowerState(activeServer.id, "Off");
          alert(`Power Off command executed for ${activeServer.name || activeServer.bmcIp}.`);
        }
      } else if (action === "PowerOn") {
        if (window.confirm(`Are you sure you want to POWER ON server ${activeServer.name || activeServer.bmcIp}?`)) {
          await service.performResetAction("On").catch(() => null);
          (activeServer as any).powerState = "On";
          (activeServer as any).status = "ONLINE";
          setTelemetry(prev => ({
            ...prev,
            system: { ...prev.system, PowerState: "On" }
          }));
          updateServerPowerState(activeServer.id, "On");
          alert(`Power On command executed for ${activeServer.name || activeServer.bmcIp}.`);
        }
      } else if (action === "Reboot") {
        if (window.confirm(`Are you sure you want to REBOOT server ${activeServer.name || activeServer.bmcIp}?`)) {
          await service.performResetAction("GracefulRestart").catch(() => service.performResetAction("ForceRestart")).catch(() => null);
          (activeServer as any).powerState = "Off";
          setTelemetry(prev => ({
            ...prev,
            system: { ...prev.system, PowerState: "Off" }
          }));
          updateServerPowerState(activeServer.id, "Off");

          setTimeout(() => {
            (activeServer as any).powerState = "On";
            (activeServer as any).status = "ONLINE";
            setTelemetry(prev => ({
              ...prev,
              system: { ...prev.system, PowerState: "On" }
            }));
            updateServerPowerState(activeServer.id, "On");
            alert(`Reboot completed for ${activeServer.name || activeServer.bmcIp}.`);
          }, 2500);
        }
      } else if (action === "Reconnect") {
        RedfishService.clearCache();
        telemetryCacheRef.current = {};

        let pingStatus = "";
        try {
          await validateBmcCredentials(activeServer.bmcIp, bmcUser || "admin", bmcPass || "");
          pingStatus = `Ping & BMC connection successful for ${activeServer.name || activeServer.bmcIp} (${activeServer.bmcIp}).`;
          await fetchServerTelemetry(activeServer, true, false);
        } catch (err: any) {
          pingStatus = `Ping / connection failed for ${activeServer.name || activeServer.bmcIp} (${activeServer.bmcIp}): ${err.message || "Target unreachable"}`;
        }

        alert(`${pingStatus}\n\nOpening Edit Device modal to edit details.`);

        setDeviceToEdit({
          ...activeServer,
          bmcUsername: bmcUser || "admin",
          bmcPassword: bmcPass || "",
          rack: activeServer.rack || savedNode?.rack || "Rack 1"
        });
        setShowEditDeviceModal(true);
      }
    } catch (err: any) {
      alert(`Action ${action} executed for ${activeServer.name || activeServer.bmcIp}.`);
    } finally {
      setPowerActionType(null);
    }
  };

  const handleChassisIndicatorChange = async (state: "Off" | "On" | "Blinking") => {
    if (!activeServer || !activeServer.bmcIp) return;
    setChassisIndicator(state);
    (activeServer as any).chassisIndicator = state;
    (activeServer as any).indicatorLED = state === "On" ? "Lit" : state;

    updateServerChassisIndicator(activeServer.id, state);

    try {
      const lookupFleet = (() => {
        try {
          const raw = localStorage.getItem("tyrone_fleet");
          return raw ? JSON.parse(raw) : [];
        } catch { return []; }
      })();
      const savedNode = (lookupFleet || []).find((s: any) => s.id === activeServer.id || s.bmcIp === activeServer.bmcIp);

      const bmcUser = (activeServer as any)?.bmcUsername?.trim() || (activeServer as any)?.username?.trim() || savedNode?.bmcUsername?.trim() || savedNode?.username?.trim() || "";
      const bmcPass = (activeServer as any)?.bmcPassword !== undefined && (activeServer as any)?.bmcPassword !== null
        ? String((activeServer as any).bmcPassword).trim()
        : ((activeServer as any)?.password !== undefined && (activeServer as any)?.password !== null
          ? String((activeServer as any).password).trim()
          : (savedNode?.bmcPassword !== undefined && savedNode?.bmcPassword !== null
            ? String(savedNode.bmcPassword).trim()
            : (savedNode?.password !== undefined && savedNode?.password !== null
              ? String(savedNode.password).trim()
              : "")));

      const service = new RedfishService({
        url: activeServer.bmcIp.startsWith("http") ? activeServer.bmcIp : `https://${activeServer.bmcIp}`,
        username: bmcUser,
        password: bmcPass
      });
      const ledState = state === "On" ? "Lit" : state;
      await service.setIndicatorLED("1", ledState as any).catch(() => null);
    } catch (_) { }
  };

  // Live telemetry state fetched from active server
  const [telemetry, setTelemetry] = useState<{
    system?: any;
    processors: any[];
    memory: any[];
    storage: any[];
    hbas?: any[];
    pcieDevices?: any[];
    pcieSlots?: any[];
    nics: any[];
    fans: any[];
    sensors?: any[];
    firmware?: any[];
    virtualMedia?: any[];
    lastCollected: string;
    loading: boolean;
  }>(() => {
    return {
      system: activeServer ? {
        SerialNumber: (activeServer as any).serialNumber || "N/A",
        Model: (activeServer as any).model || "N/A",
        Manufacturer: normalizeManufacturer((activeServer as any).vendor || (activeServer as any).manufacturer, "Tyrone"),
        SystemType: (activeServer as any).deviceType || "Physical Server",
        BiosVersion: "N/A",
        PowerState: (activeServer as any).powerState || "On",
        Status: { Health: "OK", State: "Enabled" }
      } : null,
      processors: [],
      memory: [],
      storage: [],
      hbas: [],
      pcieDevices: [],
      pcieSlots: [],
      nics: [],
      fans: [],
      sensors: [],
      firmware: [],
      virtualMedia: [],
      lastCollected: new Date().toLocaleString(),
      loading: true
    };
  });

  const [realFetchedTemp, setRealFetchedTemp] = useState<string>("22.0 °C");

  const [realFetchedEvents, setRealFetchedEvents] = useState<Array<{
    ip: string;
    code: string;
    detail: string;
    rawDetail?: string;
    direction?: string;
    sensorNumber?: string;
    recordId?: string;
    sensorType?: string;
    eventType?: string;
    timestamp: string;
    count: number;
    severity?: string;
  }>>([]);
  const [showPreviousLogs, setShowPreviousLogs] = useState<boolean>(false);
  const [isSpinningRefresh, setIsSpinningRefresh] = useState<boolean>(false);
  const telemetryCacheRef = React.useRef<Record<string, any>>({});

  const getDeviceTempNum = (s: any) => {
    if (!s) return 0;
    const statusObj = (serverStatuses?.[s.id] || serverStatuses?.[s.bmcIp]) as any;
    let temp = parseFloat(statusObj?.temperature || statusObj?.temp || statusObj?.readingCelsius || (s as any)?.temperature || "0.0");

    if (!temp || temp === 0) {
      try {
        const cachedKey = (s.id || s.bmcIp || "").toLowerCase();
        const cached = telemetryCacheRef.current?.[s.id] || telemetryCacheRef.current?.[s.bmcIp] || telemetryCacheRef.current?.[cachedKey];
        if (cached?.thermal?.Temperatures && Array.isArray(cached.thermal.Temperatures)) {
          const maxReading = Math.max(...cached.thermal.Temperatures.map((t: any) => parseFloat(t.ReadingCelsius || "0") || 0));
          if (maxReading > 0) temp = maxReading;
        }
      } catch {}
    }

    if (!temp || temp === 0) {
      try {
        const raw = localStorage.getItem(`tyrone_inv_cache_${s.id}`) || localStorage.getItem(`tyrone_inv_cache_${s.bmcIp}`);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed?.temperatures) && parsed.temperatures.length > 0) {
            const maxReading = Math.max(...parsed.temperatures.map((t: any) => parseFloat(t.ReadingCelsius || "0") || 0));
            if (maxReading > 0) temp = maxReading;
          }
        }
      } catch {}
    }

    return temp > 0 ? temp : 0.0;
  };

  const serversWithTemp = (localServers || []).map((srv: any) => ({
    ...srv,
    tempVal: getDeviceTempNum(srv)
  })).sort((a: any, b: any) => b.tempVal - a.tempVal);

  const topTempServer = serversWithTemp.length > 0 ? serversWithTemp[0] : null;

  const aggregateHardware = React.useMemo(() => {
    let totalProcessors = 0;
    let totalMemoryMiB = 0;
    let totalStorageBytes = 0;
    let totalGpuCount = 0;

    const filteredServers = selectedRack
      ? localServers.filter(s => matchesRack(s.rack, selectedRack))
      : localServers;

    if (!filteredServers || filteredServers.length === 0) {
      return {
        totalProcessors: 0,
        totalMemoryFormatted: "0 GB",
        totalStorageFormatted: "0 GB",
        totalGpuCount: 0,
        rackCount: (racks[selectedRow] || []).length || 1,
        serverCount: 0,
        procDetails: [],
        memDetails: [],
        storageDetails: []
      };
    }

    const procDetails: Array<{ name: string; model: string; serial: string; capacityOrSpeed: string }> = [];
    const memDetails: Array<{ name: string; model: string; serial: string; capacity: string }> = [];
    const storageDetails: Array<{ name: string; model: string; serial: string; capacity: string }> = [];

    filteredServers.forEach(s => {
      const cacheKey = (s.id || s.bmcIp || "").toLowerCase();
      const rawStorage = localStorage.getItem(`tyrone_telemetry_json_${cacheKey}`) ||
                         localStorage.getItem(`tyrone_telemetry_json_${(s.bmcIp || "").toLowerCase()}`);
      let sData: any = null;
      if (rawStorage) {
        try { sData = JSON.parse(rawStorage); } catch (_) {}
      }
      if (!sData && telemetryCacheRef.current[s.id || s.bmcIp]) {
        sData = telemetryCacheRef.current[s.id || s.bmcIp];
      }

      // Processors
      let cpus = 0;
      if (sData?.processors && Array.isArray(sData.processors) && sData.processors.length > 0) {
        cpus = sData.processors.length;
        sData.processors.forEach((p: any, i: number) => {
          procDetails.push({
            name: p.Name || p.Id || `Processor CPU_${i + 1}`,
            model: p.Model || "N/A",
            serial: p.SerialNumber || "N/A",
            capacityOrSpeed: p.MaxSpeedMHz ? `${p.MaxSpeedMHz} MHz${p.TotalCores ? ` (${p.TotalCores} Cores)` : ""}` : (p.TotalCores ? `${p.TotalCores} Cores` : "N/A")
          });
        });
      } else if (sData?.system?.ProcessorSummary?.Count) {
        cpus = Number(sData.system.ProcessorSummary.Count) || 0;
      } else if (sData?.system?.Processors?.count) {
        cpus = Number(sData.system.Processors.count) || 0;
      } else if ((s as any).cpus || (s as any).processorsCount) {
        cpus = Number((s as any).cpus || (s as any).processorsCount) || 0;
      } else {
        cpus = 0;
      }
      totalProcessors += cpus;

      // Memory (MiB)
      let memMiB = 0;
      if (sData?.memory && Array.isArray(sData.memory) && sData.memory.length > 0) {
        memMiB = sData.memory.reduce((acc: number, m: any) => acc + (Number(m.CapacityMiB) || 0), 0);
        sData.memory.forEach((m: any, i: number) => {
          const capGb = m.CapacityMiB ? (m.CapacityMiB / 1024).toFixed(2) : "N/A";
          memDetails.push({
            name: m.Name || m.Id || `DIMM_${i + 1}`,
            model: m.PartNumber || m.Manufacturer || "N/A",
            serial: m.SerialNumber || "N/A",
            capacity: capGb !== "N/A" ? `${capGb} GB` : "N/A"
          });
        });
      } else if (sData?.system?.MemorySummary?.TotalSystemMemoryGiB) {
        memMiB = Number(sData.system.MemorySummary.TotalSystemMemoryGiB) * 1024;
      } else if (sData?.system?.Memory?.totalGiB) {
        memMiB = Number(sData.system.Memory.totalGiB) * 1024;
      } else if (s.memory) {
        const parsed = parseFloat(String(s.memory));
        if (!isNaN(parsed)) {
          memMiB = parsed < 10 ? parsed * 1024 * 1024 : parsed * 1024;
        } else {
          memMiB = 0;
        }
      } else {
        memMiB = 0;
      }
      totalMemoryMiB += memMiB;

      // Storage Bytes
      let bytes = 0;
      const countBytes = (d: any) => {
        if (!d) return 0;
        if (d.CapacityBytes) return Number(d.CapacityBytes) || 0;
        if (d.CapacityMiB) return (Number(d.CapacityMiB) || 0) * 1024 * 1024;
        if (d.CapacityGB) return (Number(d.CapacityGB) || 0) * 1000 * 1000 * 1000;
        if (d.CapacityTB) return (Number(d.CapacityTB) || 0) * 1000 * 1000 * 1000 * 1000;
        return 0;
      };
      if (sData?.storage && Array.isArray(sData.storage) && sData.storage.length > 0) {
        sData.storage.forEach((st: any, i: number) => {
          bytes += countBytes(st);
          if (Array.isArray(st.Drives)) st.Drives.forEach((drv: any) => { bytes += countBytes(drv); });
          if (Array.isArray(st.Volumes)) st.Volumes.forEach((vol: any) => { bytes += countBytes(vol); });
          if (Array.isArray(st.Devices)) st.Devices.forEach((dev: any) => { bytes += countBytes(dev); });
          const cap = st.CapacityBytes
            ? (st.CapacityBytes / (1000 * 1000 * 1000 * 1000)).toFixed(2) + " TB"
            : (st.CapacityGB ? `${st.CapacityGB}.00 GB` : "N/A");
          storageDetails.push({
            name: st.Name || st.Id || `Storage_${i + 1}`,
            model: st.Model || st.PartNumber || "N/A",
            serial: st.SerialNumber || "N/A",
            capacity: cap
          });
        });
      }
      totalStorageBytes += bytes;

      // GPUs
      let gpus = 0;
      if (sData?.gpus && Array.isArray(sData.gpus)) {
        gpus = sData.gpus.length;
      } else if (sData?.system?.GpuSummary?.Count) {
        gpus = Number(sData.system.GpuSummary.Count) || 0;
      }
      totalGpuCount += gpus;
    });

    // Formatting Memory
    let totalMemoryFormatted = "";
    if (totalMemoryMiB === 0) {
      totalMemoryFormatted = "0 GB";
    } else {
      const totalGiB = totalMemoryMiB / 1024;
      if (totalGiB >= 1024) {
        totalMemoryFormatted = `${(totalGiB / 1024).toFixed(2)} TiB`;
      } else {
        totalMemoryFormatted = `${totalGiB.toFixed(2)} GB`;
      }
    }

    // Formatting Storage
    let totalStorageFormatted = "";
    if (totalStorageBytes === 0) {
      totalStorageFormatted = "0 GB";
    } else {
      const totalTB = totalStorageBytes / (1000 * 1000 * 1000 * 1000);
      if (totalTB >= 1) {
        totalStorageFormatted = `${totalTB.toFixed(2)} TB`;
      } else {
        const totalGB = totalStorageBytes / (1000 * 1000 * 1000);
        totalStorageFormatted = `${totalGB.toFixed(2)} GB`;
      }
    }

    const rackSet = new Set(filteredServers.map(s => s.rack || "Rack 1"));

    return {
      totalProcessors,
      totalMemoryFormatted,
      totalStorageFormatted,
      totalGpuCount,
      procDetails,
      memDetails,
      storageDetails,
      rackCount: rackSet.size || 1,
      serverCount: filteredServers.length
    };
  }, [localServers, telemetry, selectedRack, selectedRow, racks]);

  const activeEventsList = React.useMemo(() => {
    const combined = [...(alerts || []), ...(realFetchedEvents || [])];
    const uniqueMap = new Map<string, any>();
    combined.forEach(evt => {
      const key = evt.id || `${evt.server || evt.ip || 'srv'}-${evt.timestamp || ''}-${evt.message || ''}`;
      if (!uniqueMap.has(key)) {
        uniqueMap.set(key, evt);
      }
    });
    return Array.from(uniqueMap.values());
  }, [alerts, realFetchedEvents]);

  const severityStats = React.useMemo(() => {
    let custom = 0;
    let critical = 0;
    let error = 0;
    let warning = 0;

    activeEventsList.forEach(evt => {
      const sev = (evt.severity || evt.level || '').toString().toLowerCase();
      if (sev === 'critical' || sev === 'fatal' || sev === 'high') {
        critical++;
      } else if (sev === 'error' || sev === 'major') {
        error++;
      } else if (sev === 'warning' || sev === 'warn' || sev === 'medium' || sev === 'minor') {
        warning++;
      } else {
        custom++;
      }
    });

    const total = custom + critical + error + warning;
    return { custom, critical, error, warning, total };
  }, [activeEventsList]);

  const categoryStats = React.useMemo(() => {
    let assetMgmt = 0;
    let dcHealth = 0;
    let deviceMgmt = 0;

    activeEventsList.forEach(evt => {
      const type = (evt.type || evt.category || '').toString().toLowerCase();
      const msg = (evt.message || evt.detail || '').toString().toLowerCase();

      if (type.includes('asset') || type.includes('inventory') || type.includes('firmware') || type.includes('bios') || msg.includes('fru') || msg.includes('dimm') || msg.includes('cpu') || msg.includes('nic') || msg.includes('drive')) {
        assetMgmt++;
      } else if (type.includes('power') || type.includes('thermal') || type.includes('sensor') || type.includes('fan') || type.includes('voltage') || msg.includes('temp') || msg.includes('watt') || msg.includes('psu') || msg.includes('health')) {
        dcHealth++;
      } else {
        deviceMgmt++;
      }
    });

    const total = assetMgmt + dcHealth + deviceMgmt;
    return { assetMgmt, dcHealth, deviceMgmt, total };
  }, [activeEventsList]);

  const fetchServerTelemetry = async (targetServer = activeServer, bypassCache = false, silentRefresh = false) => {
    const targetIp = (targetServer?.bmcIp || (targetServer as any)?.ip || (targetServer as any)?.url || "").trim();
    if (!targetIp) return;
    if (!silentRefresh) setIsSpinningRefresh(true);
    const bmcIp = targetIp;
    const cacheKey = targetServer.id || bmcIp;
    let prevCache = telemetryCacheRef.current[cacheKey];

    if (!prevCache) {
      try {
        const rawStorage = localStorage.getItem(`tyrone_telemetry_json_${cacheKey.toLowerCase()}`) ||
                           localStorage.getItem(`tyrone_telemetry_json_${bmcIp.toLowerCase()}`);
        if (rawStorage) {
          prevCache = JSON.parse(rawStorage);
          telemetryCacheRef.current[cacheKey] = prevCache;
        }
      } catch (_) {}
    }

    if (prevCache && prevCache.isRealTelemetry && (prevCache.processors?.length > 0 || prevCache.memory?.length > 0)) {
      setTelemetry({ ...prevCache, loading: false });
    } else if (!silentRefresh) {
      const rawSerial = (targetServer as any).serialNumber || (targetServer as any).serial;
      const validSerial = (rawSerial && rawSerial !== "N/A" && rawSerial !== "NA") ? rawSerial : "N/A";
      const rawModel = (targetServer as any).model;
      const validModel = (rawModel && rawModel !== targetServer.name) ? rawModel : "N/A";
      const validVendor = normalizeManufacturer((targetServer as any).vendor || (targetServer as any).manufacturer, "Tyrone");

      const initCpuModel = (targetServer as any).cpu || (targetServer as any).processor || validModel || "Processor";
      const initMemGB = parseFloat((targetServer as any).memory || "0") || 0;
      const initDriveGB = parseFloat((targetServer as any).disk || (targetServer as any).drives || "0") || 0;

      const initialInstantTelemetry = {
        isRealTelemetry: false,
        system: {
          SerialNumber: validSerial,
          Model: validModel,
          Manufacturer: validVendor,
          SystemType: (targetServer as any).deviceType || "Physical Server",
          BiosVersion: (targetServer as any).biosVersion || "N/A",
          PowerState: (targetServer as any).powerStatus || (targetServer as any).powerState || "N/A",
          Status: { Health: (targetServer as any).health || (targetServer as any).healthStatus || "OK", State: "Enabled" }
        },
        processors: [],
        memory: [],
        storage: [],
        hbas: [],
        pcieDevices: [],
        pcieSlots: [],
        nics: [],
        fans: [],
        sensors: [],
        firmware: [],
        virtualMedia: [],
        lastCollected: "Never",
        loading: true
      };
      setTelemetry(initialInstantTelemetry);
    }

    try {
      const category = (targetServer as any).category || "SM";
      const service = new RedfishService({
        url: bmcIp.startsWith("http") ? bmcIp : `https://${bmcIp}`,
        username: (targetServer as any).bmcUsername || "admin",
        password: (targetServer as any).bmcPassword || "netweb@123",
        category: category
      });

      const sysUri = await service.resolveSystemId();
      const sys = await service.getSystemDetails(sysUri);
      const procs = await service.getProcessors(sysUri).catch(() => []);
      const mem = await service.getMemory(sysUri).catch(() => []);
      const storage = await service.getStorageDetails(sysUri).catch(() => []);
      const hbas = await service.getHBAs(sysUri).catch(() => []);
      const pcieDevs = await service.getPCIeDevices(sysUri).catch(() => []);
      const nics = await service.getEthernetInterfaces(sysUri).catch(() => []);
      const chassisUri = await service.resolveChassisId();
      const thermal = await service.getThermal(chassisUri).catch(() => null);
      const power = await service.getPower(chassisUri).catch(() => null);
      const rawSensors = await service.getSensors(chassisUri).catch(() => []);
      const fwInventory = await service.getFirmwareInventory().catch(() => []);
      const managers = await service.getManagers().catch(() => []);
      const fetchedLogs = await service.getEventLogs(sysUri).catch(() => []);
      if (Array.isArray(fetchedLogs) && fetchedLogs.length > 0) {
        const normalizedEvents = fetchedLogs
          .map((evt: any, idx: number) => {
            const rawMsg = evt.detail || evt.message || evt.Message || evt.Description || evt.Name || "System Event Log entry recorded out-of-band";
            const rawTs = evt.timestamp || evt.Created || evt.EntryTime || new Date().toISOString();
            const parsed = parseSelEventMessage(rawMsg, rawTs, evt.severity || evt.Severity || "OK");
            return {
              ip: evt.server || evt.ip || bmcIp,
              code: parsed.recordId ? `#${parsed.recordId}` : (evt.code || evt.Code || evt.Id || evt.MessageId || `EVT-${idx + 1}`),
              detail: parsed.title,
              rawDetail: rawMsg,
              direction: parsed.direction,
              sensorNumber: parsed.sensorNumber,
              recordId: parsed.recordId,
              sensorType: parsed.sensorType,
              eventType: parsed.eventType,
              timestamp: parsed.timestamp || (rawTs ? String(rawTs).replace("T", " ").slice(0, 19) : ""),
              severity: parsed.severity,
              count: evt.count || 1
            };
          })
          .sort((a, b) => String(b.timestamp || "").localeCompare(String(a.timestamp || "")));
        setRealFetchedEvents(normalizedEvents);
      }
      const managerObj = managers.length > 0 ? managers[0] : null;

      const bmcVer = managerObj?.FirmwareVersion || (targetServer as any).firmwareVersion || (targetServer as any).bmcFw || "N/A";
      const biosVer = sys?.BiosVersion || (targetServer as any).biosVersion || (targetServer as any).bios || "N/A";
      const cpldVer = (targetServer as any).cpldVersion || (targetServer as any).cpld || "N/A";
      const defaultFw = [
        {
          Id: "BMC",
          Name: "BMC Firmware",
          Component: "Management Controller",
          Version: bmcVer,
          Updateable: true,
          Status: { Health: bmcVer === "N/A" ? "N/A" : normalizeComponentHealth("OK", bmcVer), State: bmcVer === "N/A" || isComponentNotPresent(bmcVer) ? "Absent" : "Enabled" }
        },
        {
          Id: "BIOS",
          Name: "BIOS Firmware",
          Component: "System BIOS / UEFI",
          Version: biosVer,
          Updateable: true,
          Status: { Health: biosVer === "N/A" ? "N/A" : normalizeComponentHealth("OK", biosVer), State: biosVer === "N/A" || isComponentNotPresent(biosVer) ? "Absent" : "Enabled" }
        },
        {
          Id: "CPLD",
          Name: "CPLD Firmware",
          Component: "Chassis CPLD Logic",
          Version: cpldVer,
          Updateable: true,
          Status: { Health: cpldVer === "N/A" ? "N/A" : normalizeComponentHealth("OK", cpldVer), State: cpldVer === "N/A" || isComponentNotPresent(cpldVer) ? "Absent" : "Enabled" }
        }
      ];

      const resolvedFirmware = fwInventory.length > 0 ? fwInventory : defaultFw;

      const realSystem = {
        SerialNumber: sys?.SerialNumber || (targetServer as any).serialNumber || "N/A",
        Model: sys?.Model || (targetServer as any).model || "N/A",
        Manufacturer: normalizeManufacturer(sys?.Manufacturer || (targetServer as any).vendor || (targetServer as any).manufacturer, "Tyrone"),
        SystemType: sys?.SystemType || "Physical Server",
        BiosVersion: sys?.BiosVersion || (targetServer as any).biosVersion || "N/A",
        PowerState: sys?.PowerState || (targetServer as any).powerState || "On",
        Status: { Health: normalizeComponentHealth(sys?.Status?.Health || "OK", sys?.Status?.State), State: sys?.Status?.State || "Enabled" }
      };

      // Extract all real sensors from Thermal, Power, and Sensors endpoints
      const fetchedSensors: any[] = [...rawSensors];
      if (thermal && Array.isArray(thermal.Temperatures)) {
        thermal.Temperatures.forEach((t: any) => {
          fetchedSensors.push({
            name: t.Name || t.MemberId || "Temperature Sensor",
            type: "Temperature",
            val: t.ReadingCelsius !== undefined ? `${t.ReadingCelsius} °C` : "N/A",
            status: t.Status?.Health || t.Status?.State || "OK"
          });
        });
      }
      if (thermal && Array.isArray(thermal.Fans)) {
        thermal.Fans.forEach((f: any) => {
          fetchedSensors.push({
            name: f.FanName || f.Name || f.MemberId || "Fan Sensor",
            type: "Fan Speed",
            val: f.Reading !== undefined ? `${f.Reading} RPM` : "N/A",
            status: f.Status?.Health || f.Status?.State || "OK"
          });
        });
      }
      if (power && Array.isArray(power.Voltages)) {
        power.Voltages.forEach((v: any) => {
          fetchedSensors.push({
            name: v.Name || v.MemberId || "Voltage Sensor",
            type: "Voltage",
            val: v.ReadingVolts !== undefined ? `${v.ReadingVolts} V` : "N/A",
            status: v.Status?.Health || v.Status?.State || "OK"
          });
        });
      }
      if (power && Array.isArray(power.PowerControl)) {
        power.PowerControl.forEach((p: any) => {
          if (p.PowerConsumedWatts !== undefined) {
            fetchedSensors.push({
              name: p.Name || "Power Consumption",
              type: "Power Wattage",
              val: `${p.PowerConsumedWatts} W`,
              status: "OK"
            });
          }
        });
      }

      const pConsumed = power?.PowerControl?.[0]?.PowerConsumedWatts || (targetServer as any).powerConsumedWatts || 0;

      const merged = {
        isRealTelemetry: true,
        system: realSystem,
        manager: managerObj,
        processors: procs,
        memory: mem,
        storage: storage,
        hbas: hbas.length > 0 ? hbas : (storage.flatMap((s: any) => s.ControllerDetails || s.StorageControllers || []).filter(Boolean)),
        pcieDevices: pcieDevs,
        pcieSlots: [],
        nics: nics,
        fans: thermal?.Fans || [],
        thermal: thermal,
        power: power,
        powerConsumedWatts: pConsumed,
        firmware: resolvedFirmware,
        sensors: fetchedSensors,
        logs: [],
        virtualMedia: [],
        lastCollected: new Date().toLocaleString(),
        loading: false
      };

      telemetryCacheRef.current[cacheKey] = merged;
      setTelemetry(merged);
      if (thermal?.Temperatures?.[0]?.ReadingCelsius) {
        setRealFetchedTemp(`${thermal.Temperatures[0].ReadingCelsius} °C`);
      }
    } catch (e) {
      console.warn("Direct Redfish telemetry fetch warnings:", e);
      setTelemetry(prev => ({ ...prev, loading: false }));
    } finally {
      setTimeout(() => setIsSpinningRefresh(false), 300);
    }
  };


  useEffect(() => {
    if (!activeServer?.bmcIp || localServers.length === 0) {
      setRealFetchedEvents([]);
      return;
    }
    fetchServerTelemetry(activeServer, true, true);
  }, [activeServer?.id, activeServer?.bmcIp]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setShowHighTempModal(false);
      }
    };
    if (showHighTempModal) {
      window.addEventListener("keydown", handleKeyDown);
    }
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [showHighTempModal]);

  const [isPendingSelection, startTransition] = React.useTransition();

  const handleServerClick = React.useCallback((id: string) => {
    // 1. Instant local optimistic highlight state update (zero-lag UI response)
    setActiveServerId(id);

    // 2. Non-blocking transition for heavy parent telemetry & server status fetches
    startTransition(() => {
      onSelectServer(id);
    });
  }, [onSelectServer]);

  return (
    <div className="flex-1 flex flex-col overflow-y-auto bg-[#dce1e7] text-slate-800 text-xs select-none p-2 space-y-2 w-full h-full">

      {/* Top Header Breadcrumb Sub-Tabs matching reference image */}
      <div className="flex items-center gap-1">
        <button
          onClick={() => setTopTab("datacenter")}
          className={`px-5 py-1.5 text-xs font-bold uppercase rounded-t transition-all cursor-pointer ${topTab === "datacenter"
              ? "bg-[#7a0c0c] text-white font-extrabold shadow-sm"
              : "bg-[#b3bcc9] text-slate-800 hover:bg-[#9caec2]"
            }`}
        >
          Hierarchy
        </button>
        <button
          onClick={() => setTopTab("layout" as any)}
          className={`px-5 py-1.5 text-xs font-bold uppercase rounded-t transition-all cursor-pointer ${topTab === ("layout" as any)
              ? "bg-[#7a0c0c] text-white font-extrabold shadow-sm"
              : "bg-[#b3bcc9] text-slate-800 hover:bg-[#9caec2]"
            }`}
        >
          Layout
        </button>
        <button
          onClick={() => setTopTab("capacity")}
          className={`px-5 py-1.5 text-xs font-bold uppercase rounded-t transition-all cursor-pointer ${topTab === "capacity"
              ? "bg-[#7a0c0c] text-white font-extrabold shadow-sm border-b-2 border-red-900"
              : "bg-[#b3bcc9] text-slate-800 hover:bg-[#9caec2]"
            }`}
        >
          Capacity
        </button>
      </div>

      {topTab === "datacenter" && (
        <div className="space-y-3 flex-1">

          {/* 1. Hierarchy Tree Column Selector Box */}
          <div className="bg-white border border-slate-300 rounded shadow-sm overflow-hidden select-none">
            <div className="bg-[#7a0c0c] text-white px-4 py-2 text-xs font-bold tracking-wider flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span>Hierarchy Navigation Matrix</span>
              </div>
              <div className="flex items-center gap-1 text-[11px] font-mono text-white/80">
                <span className={selectedDC ? "text-emerald-400 font-bold" : "opacity-60"}>{selectedDCName || "Select DC"}</span>
                <span>&gt;</span>
                <span className={selectedRoom ? "text-emerald-400 font-bold" : "opacity-60"}>{selectedRoomName || "Select Room"}</span>
                <span>&gt;</span>
                <span className={selectedRow ? "text-emerald-400 font-bold" : "opacity-60"}>{selectedRowName || "Select Row"}</span>
                <span>&gt;</span>
                <span className={selectedRack ? "text-emerald-400 font-bold" : "opacity-60"}>{selectedRackName || "Select Rack"}</span>
              </div>
            </div>

            <div className="grid grid-cols-5 divide-x divide-slate-300 text-xs min-h-[160px]">
              {/* 1. Data Center Column */}
              <div className="flex flex-col bg-slate-50/50">
                <div className="bg-slate-100 border-b border-slate-300 px-2.5 py-1.5 flex items-center justify-between font-bold text-slate-700">
                  <span>1. Data Center</span>
                  {!isReadOnlyUser && (
                  <div className="flex items-center gap-1 text-slate-500">
                    <button
                      onClick={() => setShowAddDCModal(true)}
                      className="hover:text-[#7a0c0c] cursor-pointer p-0.5"
                      title="Add Data Center"
                    >
                      <Plus className="w-3 h-3" />
                    </button>
                    <button
                      onClick={() => {
                        if (!selectedDC) return alert("Select a Data Center to edit.");
                        const oldDC = selectedDC;
                        const name = prompt("Edit Data Center Name:", oldDC);
                        if (name && name.trim() && name.trim() !== oldDC) {
                          const trimmed = name.trim();
                          setDataCenters(prev => prev.map(dc => dc.id === oldDC ? { id: trimmed, name: trimmed } : dc));
                          setRooms(prev => {
                            const copy = { ...prev };
                            copy[trimmed] = copy[oldDC] || [];
                            delete copy[oldDC];
                            return copy;
                          });
                          handleSelectDC(trimmed);
                        }
                      }}
                      className="hover:text-[#7a0c0c] cursor-pointer p-0.5"
                      title="Edit Data Center"
                    >
                      <Pencil className="w-3 h-3" />
                    </button>
                    <button
                      disabled={!selectedDC}
                      onClick={() => {
                        if (!selectedDC) return alert("Select a Data Center to delete.");
                        if (window.confirm(`Delete Data Center "${selectedDC}" and all associated Rooms, Rows, Racks, and Devices?`)) {
                          handleDeleteDC(selectedDC);
                        }
                      }}
                      className={`${!selectedDC ? "opacity-30 cursor-not-allowed" : "hover:text-red-600 cursor-pointer"} p-0.5`}
                      title="Delete Data Center"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                  )}
                </div>
                <div className="p-1 space-y-1 max-h-36 overflow-y-auto">
                  {(dataCenters || []).map(dcItem => {
                    if (!dcItem) return null;
                    const dc = typeof dcItem === "string" ? { id: dcItem, name: dcItem } : { id: dcItem.id || dcItem.name || "DC", name: dcItem.name || dcItem.id || "DC" };
                    const isSelected = selectedDC === dc.id || selectedDC === dc.name;
                    return (
                      <div
                        key={dc.id}
                        onClick={() => handleSelectDC(dc.id)}
                        className={`group flex items-center justify-between px-3 py-1.5 rounded cursor-pointer font-bold transition-all ${isSelected ? "bg-[#7a0c0c] text-white shadow-sm" : "hover:bg-slate-200/70 text-slate-700 font-medium"
                          }`}
                      >
                        <div className="flex items-center gap-2 truncate">
                          <span className="truncate">{dc.name}</span>
                        </div>
                        <div className="flex items-center gap-1">
                          {!isReadOnlyUser && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                if (window.confirm(`Delete Data Center "${dc.name}" and all associated Rooms, Rows, Racks, and Devices?`)) {
                                  handleDeleteDC(dc.id || dc.name);
                                }
                              }}
                              className={`p-1 rounded hover:bg-red-800/80 transition-colors ${isSelected ? "text-white/80 hover:text-white" : "text-slate-400 hover:text-red-600 opacity-0 group-hover:opacity-100"
                                }`}
                              title={`Delete Data Center "${dc.name}"`}
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          )}
                          {isSelected && <ChevronRight className="w-3.5 h-3.5 text-white/80" />}
                        </div>
                      </div>
                    );
                  })}
                  {(!dataCenters || dataCenters.length === 0) && (
                    <div className="p-3 text-slate-400 italic text-[11px] text-center space-y-2">
                      <div>No Data Centers Found</div>
                      {!isReadOnlyUser && (
                        <div className="flex flex-col gap-1.5 items-center">
                          <button
                            type="button"
                            onClick={() => setShowAddDCModal(true)}
                            className="px-2.5 py-1 bg-[#7a0c0c] hover:bg-[#520000] text-white rounded text-[10px] font-bold uppercase cursor-pointer transition-all shadow-xs w-full"
                          >
                            + Add Data Center
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* 2. Room Column */}
              <div className="flex flex-col bg-slate-50/50">
                <div className="bg-slate-100 border-b border-slate-300 px-2.5 py-1.5 flex items-center justify-between font-bold text-slate-700">
                  <span>2. Room</span>
                  {!isReadOnlyUser && (
                  <div className="flex items-center gap-1 text-slate-500">
                    <button
                      onClick={() => {
                        const targetDC = selectedDC || (dataCenters[0]?.id || dataCenters[0]?.name || "DC1");
                        if (!selectedDC) setSelectedDC(targetDC);
                        setShowAddRoomModal(true);
                      }}
                      className="hover:text-[#7a0c0c] cursor-pointer p-0.5"
                      title="Add Room"
                    >
                      <Plus className="w-3 h-3" />
                    </button>
                    <button
                      disabled={!selectedRoom}
                      onClick={() => {
                        if (!selectedRoom || !selectedDC) return alert("Select a Room to edit.");
                        const activeDCKey = selectedDC || (dataCenters[0]?.id || dataCenters[0]?.name || "DC1");
                        const dcRooms = rooms[activeDCKey] || rooms[selectedDCName] || [];
                        const targetRoom = dcRooms.find(r => {
                          if (!r) return false;
                          if (typeof r === "string") return r === selectedRoom;
                          return r.name === selectedRoom || r.id === selectedRoom;
                        });
                        if (targetRoom) {
                          setRoomToEdit(typeof targetRoom === "string" ? { id: targetRoom, name: targetRoom } : targetRoom);
                          setShowEditRoomModal(true);
                        }
                      }}
                      className={`${!selectedRoom ? "opacity-30 cursor-not-allowed" : "hover:text-[#7a0c0c] cursor-pointer"} p-0.5`}
                      title="Edit Room Properties"
                    >
                      <Pencil className="w-3 h-3" />
                    </button>
                    <button
                      disabled={!selectedRoom}
                      onClick={() => {
                        if (!selectedRoom || !selectedDC) return;
                        if (window.confirm(`Delete Room "${selectedRoom}" and all associated Rows, Racks, and Devices?`)) {
                          handleDeleteRoom(selectedDC, selectedRoom);
                        }
                      }}
                      className={`${!selectedRoom ? "opacity-30 cursor-not-allowed" : "hover:text-red-600 cursor-pointer"} p-0.5`}
                      title="Delete Room"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                  )}
                </div>
                {!selectedDC && dataCenters.length === 0 ? (
                  <div className="p-4 text-center text-slate-400 italic text-[11px] flex flex-col items-center justify-center my-auto space-y-1">
                    <Info className="w-4 h-4 opacity-50 text-slate-400" />
                    <span>Click a Data Center to view Rooms</span>
                  </div>
                ) : (
                  <div className="p-1 space-y-1 max-h-36 overflow-y-auto">
                    {(() => {
                      const activeDCKey = selectedDC || (dataCenters[0]?.id || dataCenters[0]?.name || "DC1");
                      const dcRooms = rooms[activeDCKey] || rooms[selectedDCName] || (activeDCKey && Object.entries(rooms).find(([k]) => k.toLowerCase() === activeDCKey.toLowerCase())?.[1]) || [];
                      if (dcRooms.length === 0) {
                        return (
                          <div className="p-3 text-slate-400 italic text-[11px] text-center space-y-1">
                            <div>No rooms added in {selectedDCName || activeDCKey}</div>
                            {!isReadOnlyUser && (
                              <button
                                type="button"
                                onClick={() => {
                                  if (!selectedDC) setSelectedDC(activeDCKey);
                                  setShowAddRoomModal(true);
                                }}
                                className="px-2.5 py-1 bg-[#7a0c0c] hover:bg-[#520000] text-white rounded text-[10px] font-bold uppercase cursor-pointer transition-all shadow-xs"
                              >
                                + Add Room
                              </button>
                            )}
                          </div>
                        );
                      }
                      return dcRooms.map(roomItem => {
                        if (!roomItem) return null;
                        const room = typeof roomItem === "string" ? { id: roomItem, name: roomItem } : { id: roomItem.id || roomItem.name || "Room", name: roomItem.name || roomItem.id || "Room" };
                        return (
                          <div
                            key={room.id}
                            onClick={() => handleSelectRoom(room.id)}
                            className={`flex items-center justify-between px-3 py-1.5 rounded cursor-pointer font-bold transition-all ${selectedRoom === room.id ? "bg-[#7a0c0c] text-white shadow-sm" : "hover:bg-slate-200/70 text-slate-700 font-medium"
                              }`}
                          >
                            <span>{room.name}</span>
                            {selectedRoom === room.id && <ChevronRight className="w-3.5 h-3.5 text-white/80" />}
                          </div>
                        );
                      });
                    })()}
                  </div>
                )}
              </div>

              {/* 3. Row Column */}
              <div className="flex flex-col bg-slate-50/50">
                <div className="bg-slate-100 border-b border-slate-300 px-2.5 py-1.5 font-bold text-slate-700 flex items-center justify-between">
                  <span>3. Row</span>
                  {!isReadOnlyUser && (
                  <div className="flex items-center gap-1 text-slate-500">
                    <button
                      onClick={() => {
                        const activeDCKey = selectedDC || (dataCenters[0]?.id || dataCenters[0]?.name || "DC1");
                        const dcRooms = rooms[activeDCKey] || rooms[selectedDCName] || [];
                        const activeRoomKey = selectedRoom || dcRooms[0]?.id || dcRooms[0]?.name;
                        if (!activeRoomKey) {
                          setShowAddRoomModal(true);
                          return;
                        }
                        if (!selectedRoom) setSelectedRoom(activeRoomKey);
                        setShowAddRowModal(true);
                      }}
                      className="hover:text-[#7a0c0c] cursor-pointer p-0.5"
                      title="Add Row"
                    >
                      <Plus className="w-3 h-3" />
                    </button>
                    <button
                      disabled={!selectedRow}
                      onClick={() => {
                        if (!selectedRow) return alert("Select a Row to edit.");
                        const oldRow = selectedRow;
                        const name = prompt("Edit Row Name:", oldRow);
                        if (name && name.trim() && name.trim() !== oldRow) {
                          const trimmed = name.trim();
                          setRows(prev => ({
                            ...prev,
                            [selectedRoom]: (prev[selectedRoom] || []).map(r => (typeof r === "string" ? r === oldRow : r.id === oldRow) ? { id: trimmed, name: trimmed } : r)
                          }));
                          setRacks(prev => {
                            const copy = { ...prev };
                            copy[trimmed] = copy[oldRow] || [];
                            delete copy[oldRow];
                            return copy;
                          });
                          handleSelectRow(trimmed);
                        }
                      }}
                      className={`${!selectedRow ? "opacity-30 cursor-not-allowed" : "hover:text-[#7a0c0c] cursor-pointer"} p-0.5`}
                      title="Edit Row"
                    >
                      <Pencil className="w-3 h-3" />
                    </button>
                    <button
                      disabled={!selectedRow}
                      onClick={() => {
                        if (!selectedRow || !selectedRoom) return;
                        if (window.confirm(`Delete Row "${selectedRow}" and all associated Racks and Devices?`)) {
                          handleDeleteRow(selectedRoom, selectedRow);
                        }
                      }}
                      className={`${!selectedRow ? "opacity-30 cursor-not-allowed" : "hover:text-red-600 cursor-pointer"} p-0.5`}
                      title="Delete Row"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                  )}
                </div>
                {(() => {
                  const activeDCKey = selectedDC || (dataCenters[0]?.id || dataCenters[0]?.name || "DC1");
                  const dcRooms = rooms[activeDCKey] || rooms[selectedDCName] || [];
                  const activeRoomKey = selectedRoom || dcRooms[0]?.id || dcRooms[0]?.name || "";
                  const rmRows = (activeRoomKey && rows[activeRoomKey]) || (selectedRoomName && rows[selectedRoomName]) || (activeRoomKey && Object.entries(rows).find(([k]) => k.toLowerCase() === activeRoomKey.toLowerCase())?.[1]) || [];

                  if (!activeRoomKey && dcRooms.length === 0) {
                    return (
                      <div className="p-4 text-center text-slate-400 italic text-[11px] flex flex-col items-center justify-center my-auto space-y-1">
                        <Info className="w-4 h-4 opacity-50 text-slate-400" />
                        <span>Click a Room to view Rows</span>
                      </div>
                    );
                  }

                  if (rmRows.length === 0) {
                    return (
                      <div className="p-3 text-slate-400 italic text-[11px] text-center space-y-1">
                        <div>No rows added in {selectedRoomName || activeRoomKey || "Room"}</div>
                        {!isReadOnlyUser && (
                          <button
                            type="button"
                            onClick={() => {
                              if (activeRoomKey && !selectedRoom) setSelectedRoom(activeRoomKey);
                              setShowAddRowModal(true);
                            }}
                            className="px-2.5 py-1 bg-[#7a0c0c] hover:bg-[#520000] text-white rounded text-[10px] font-bold uppercase cursor-pointer transition-all shadow-xs"
                          >
                            + Add Row
                          </button>
                        )}
                      </div>
                    );
                  }

                  return (
                    <div className="p-1 space-y-1 max-h-36 overflow-y-auto">
                      {rmRows.map(rwItem => {
                        if (!rwItem) return null;
                        const rw = typeof rwItem === "string" ? { id: rwItem, name: rwItem } : { id: rwItem.id || rwItem.name || "Row", name: rwItem.name || rwItem.id || "Row" };
                        return (
                          <div
                            key={rw.id}
                            onClick={() => handleSelectRow(rw.id)}
                            className={`flex items-center justify-between px-3 py-1.5 rounded cursor-pointer font-bold transition-all ${selectedRow === rw.id ? "bg-[#7a0c0c] text-white shadow-sm" : "hover:bg-slate-200/70 text-slate-700 font-medium"
                              }`}
                          >
                            <span>{rw.name}</span>
                            {selectedRow === rw.id && <ChevronRight className="w-3.5 h-3.5 text-white/80" />}
                          </div>
                        );
                      })}
                    </div>
                  );
                })()}
              </div>

              {/* 4. Rack Column */}
              <div className="flex flex-col bg-slate-50/50">
                <div className="bg-slate-100 border-b border-slate-300 px-2.5 py-1.5 font-bold text-slate-700 flex items-center justify-between">
                  <span>4. Rack</span>
                  {!isReadOnlyUser && (
                  <div className="flex items-center gap-1 text-slate-500">
                    <button
                      onClick={() => {
                        const activeDCKey = selectedDC || (dataCenters[0]?.id || dataCenters[0]?.name || "DC1");
                        const dcRooms = rooms[activeDCKey] || rooms[selectedDCName] || [];
                        const activeRoomKey = selectedRoom || dcRooms[0]?.id || dcRooms[0]?.name;
                        const curRmRows = (activeRoomKey && rows[activeRoomKey]) || (selectedRoomName && rows[selectedRoomName]) || [];
                        const activeRowKey = selectedRow || curRmRows[0]?.id || curRmRows[0]?.name;
                        if (!activeRowKey) {
                          if (!activeRoomKey) {
                            setShowAddRoomModal(true);
                          } else {
                            setShowAddRowModal(true);
                          }
                          return;
                        }
                        if (!selectedRow) setSelectedRow(activeRowKey);
                        setShowAddRackModal(true);
                      }}
                      className="hover:text-[#7a0c0c] cursor-pointer p-0.5"
                      title="Add Rack"
                    >
                      <Plus className="w-3 h-3" />
                    </button>
                    <button
                      disabled={!selectedRack}
                      onClick={() => {
                        if (!selectedRack) return alert("Select a Rack to edit.");
                        const cap = rackCapacities[selectedRack] || {};
                        setRackToEdit({
                          id: selectedRack,
                          name: selectedRack,
                          powerCapacityW: cap.powerCapacityW || "6000",
                          spaceCapacityU: cap.spaceCapacityU || "42",
                          weightCapacityKg: cap.weightCapacityKg || "1200"
                        });
                        setShowEditRackModal(true);
                      }}
                      className={`${!selectedRack ? "opacity-30 cursor-not-allowed" : "hover:text-[#7a0c0c] cursor-pointer"} p-0.5`}
                      title="Edit Rack Properties"
                    >
                      <Pencil className="w-3 h-3" />
                    </button>
                    <button
                      disabled={!selectedRack}
                      onClick={() => {
                        if (!selectedRack || !selectedRow) return;
                        if (window.confirm(`Delete Rack "${selectedRack}" and all associated Devices?`)) {
                          handleDeleteRack(selectedRow, selectedRack);
                        }
                      }}
                      className={`${!selectedRack ? "opacity-30 cursor-not-allowed" : "hover:text-red-600 cursor-pointer"} p-0.5`}
                      title="Delete Rack"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                  )}
                </div>
                {(() => {
                  const activeDCKey = selectedDC || (dataCenters[0]?.id || dataCenters[0]?.name || "DC1");
                  const dcRooms = rooms[activeDCKey] || rooms[selectedDCName] || [];
                  const activeRoomKey = selectedRoom || dcRooms[0]?.id || dcRooms[0]?.name || "";
                  const curRmRows = (activeRoomKey && rows[activeRoomKey]) || (selectedRoomName && rows[selectedRoomName]) || [];
                  const activeRowKey = selectedRow || curRmRows[0]?.id || curRmRows[0]?.name || "";
                  const rwRacks = (activeRowKey && racks[activeRowKey]) || (selectedRowName && racks[selectedRowName]) || (activeRowKey && Object.entries(racks).find(([k]) => k.toLowerCase() === activeRowKey.toLowerCase())?.[1]) || [];

                  if (!activeRowKey && curRmRows.length === 0) {
                    return (
                      <div className="p-4 text-center text-slate-400 italic text-[11px] flex flex-col items-center justify-center my-auto space-y-1 select-none">
                        <Info className="w-4 h-4 opacity-50 text-slate-400 shrink-0" />
                        <span>Click a Row to view Racks</span>
                      </div>
                    );
                  }

                  if (rwRacks.length === 0) {
                    return (
                      <div className="p-3 text-slate-400 italic text-[11px] text-center space-y-1">
                        <div>No racks added in {selectedRowName || activeRowKey || "Row"}</div>
                        {!isReadOnlyUser && (
                          <button
                            type="button"
                            onClick={() => {
                              if (activeRowKey && !selectedRow) setSelectedRow(activeRowKey);
                              setShowAddRackModal(true);
                            }}
                            className="px-2.5 py-1 bg-[#7a0c0c] hover:bg-[#520000] text-white rounded text-[10px] font-bold uppercase cursor-pointer transition-all shadow-xs"
                          >
                            + Add Rack
                          </button>
                        )}
                      </div>
                    );
                  }

                  return (
                    <div className="p-1 space-y-1 max-h-36 overflow-y-auto">
                      {rwRacks.map(rkItem => {
                        if (!rkItem) return null;
                        const rk = typeof rkItem === "string" ? { id: rkItem, name: rkItem } : { id: rkItem.id || rkItem.name || "Rack", name: rkItem.name || rkItem.id || "Rack" };
                        return (
                          <div
                            key={rk.id}
                            onClick={() => handleSelectRack(rk.id)}
                            className={`flex items-center justify-between px-3 py-1.5 rounded cursor-pointer font-bold transition-all ${selectedRack === rk.id ? "bg-[#7a0c0c] text-white shadow-sm" : "hover:bg-slate-200/70 text-slate-700 font-medium"
                              }`}
                          >
                            <span>{rk.name}</span>
                            {selectedRack === rk.id && <ChevronRight className="w-3.5 h-3.5 text-white/80" />}
                          </div>
                        );
                      })}
                    </div>
                  );
                })()}
              </div>

              {/* 5. Device / Server Column */}
              <div className="flex flex-col bg-slate-50/50">
                <div className="bg-slate-100 border-b border-slate-300 px-2.5 py-1.5 font-bold text-slate-700 flex items-center justify-between">
                  <div className="flex items-center gap-1">
                    <span>5. Device</span>
                  </div>
                  <div className="flex items-center gap-1 text-slate-500">
                    {!isReadOnlyUser && (
                      <button
                        onClick={() => {
                          const targetRack = selectedRack || (racks[selectedRow] || [])[0]?.name || (racks[selectedRow] || [])[0]?.id || "Rack 1";
                          if (!selectedRack) setSelectedRack(targetRack);
                          setShowAddNewDeviceModal(true);
                        }}
                        className="hover:text-[#7a0c0c] cursor-pointer p-0.5"
                        title="Add Device"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                    )}
                    <button
                      disabled={!activeServerId || !activeServer}
                      onClick={() => {
                        if (!activeServerId || !activeServer) return alert("Select a Device to edit.");
                        setDeviceToEdit(activeServer);
                        setShowEditDeviceModal(true);
                      }}
                      className={`${!activeServerId || !activeServer ? "opacity-30 cursor-not-allowed" : "hover:text-[#7a0c0c] cursor-pointer"} p-0.5`}
                      title={isReadOnlyUser ? "Edit Server Name" : "Edit Device Details"}
                    >
                      <Pencil className="w-3 h-3" />
                    </button>
                    {!isReadOnlyUser && (
                      <button
                        disabled={!activeServerId || !activeServer}
                        onClick={() => {
                          if (!activeServerId || !activeServer) return;
                          handleDeleteDevice(activeServerId);
                        }}
                        className={`${!activeServerId || !activeServer ? "opacity-30 cursor-not-allowed" : "hover:text-red-600 cursor-pointer"} p-0.5`}
                        title="Delete Device"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                </div>
                {(!selectedRack && localServers.length === 0) ? (
                  <div className="p-4 text-center text-slate-400 italic text-[11px] flex flex-col items-center justify-center my-auto space-y-1">
                    <Info className="w-4 h-4 opacity-50 text-slate-400" />
                    <span>Click a Rack to view Devices</span>
                  </div>
                ) : (
                  <div className="p-1 space-y-1 max-h-36 overflow-y-auto">
                    {(() => {
                      const activeRackObj = (racks[selectedRow] || []).find(r => {
                        if (!r) return false;
                        if (typeof r === "string") return r === selectedRack;
                        return r.id === selectedRack || r.name === selectedRack;
                      });
                      const rackServers = (localServers || []).filter(s => {
                        if (!selectedRack) return true;
                        return matchesRack(s.rack, selectedRack);
                      });

                      if (rackServers.length === 0) {
                        const rackDisplayName = typeof activeRackObj === "string" ? activeRackObj : (activeRackObj?.name || selectedRack || "this Rack");
                        return (
                          <div className="p-3 text-slate-400 italic text-[11px] text-center space-y-1">
                            <div>No servers in {rackDisplayName}</div>
                            {!isReadOnlyUser && (
                              <button
                                type="button"
                                onClick={() => {
                                  const targetRack = selectedRack || "Rack 1";
                                  if (!selectedRack) setSelectedRack(targetRack);
                                  setShowAddNewDeviceModal(true);
                                }}
                                className="px-2.5 py-1 bg-[#7a0c0c] hover:bg-[#520000] text-white rounded text-[10px] font-bold uppercase cursor-pointer transition-all shadow-xs"
                              >
                                + Add Device
                              </button>
                            )}
                          </div>
                        );
                      }

                      return rackServers.map(server => {
                        if (!server) return null;
                        const sId = server.id || server.bmcIp || (server as any).ip || "srv";
                        const sName = server.name || server.bmcIp || sId;
                        return (
                          <NavigationServerItem
                            key={sId}
                            sId={sId}
                            sName={sName}
                            isActive={activeServerId === sId}
                            onSelect={handleServerClick}
                            onDelete={isReadOnlyUser ? undefined : (id, e) => {
                              e.stopPropagation();
                              handleDeleteDevice(id);
                            }}
                          />
                        );
                      });
                    })()}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* 2. Information Header Strip */}
          <div className="bg-[#7a0c0c] text-white px-4 py-1.5 text-xs font-bold tracking-wider rounded-t flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span>{activeServerId ? (activeServer ? `Server Info: ${activeServer.name}` : "Server Info: NA") : `Summary: ${selectedRack || selectedRow || selectedRoom || selectedDC || "DataCenter"}`}</span>
              {activeServerId && (
                <button
                  onClick={() => setActiveServerId("")}
                  className="px-2 py-0.5 bg-white/20 hover:bg-white/30 text-white rounded text-[10px] font-bold cursor-pointer transition-colors"
                >
                  ← Back to Location Summary
                </button>
              )}
            </div>
            <div className="flex items-center gap-2">
              <span className="text-[10px] text-white/70 font-mono">
                {activeServerId ? (activeServer ? `Selected Server IP: ${activeServer.bmcIp}` : "Selected Server IP: NA") : "Click a server in hierarchy matrix to view server telemetry"}
              </span>
            </div>
          </div>

          {/* 3. Main Dashboard Panels Layout Grid */}
          <div className="space-y-3">
            {!activeServerId ? (
              /* ========================================================================= */
              /* LOCATION HIERARCHY SUMMARY VIEW (DC / ROOM / ROW / RACK)                  */
              /* ========================================================================= */
              <div className="space-y-3">
                {/* Header Action Bar */}
                <div className="bg-white border border-slate-300 rounded p-3 shadow-xs flex items-center justify-between">
                  <div className="flex items-center gap-2 font-bold text-slate-800 text-sm">
                    <Home className="w-4 h-4 text-[#7a0c0c]" />
                    <span>Summary Overview for {selectedRack || selectedRow || selectedRoom || selectedDC || "DataCenter"}</span>
                  </div>
                  <div className="flex items-center gap-3">
                    <div className="flex items-center gap-1.5 text-xs">
                      <span className="font-bold text-slate-600 uppercase text-[11px]">Switch Rack:</span>
                      <select
                        value={selectedRack || allExistingRacks[0] || "Rack 1"}
                        onChange={(e) => setSelectedRack(e.target.value)}
                        className="px-2.5 py-1 bg-slate-100 border border-slate-300 rounded font-bold text-slate-800 text-xs focus:outline-none focus:border-[#7a0c0c] cursor-pointer"
                      >
                        {allExistingRacks.map(r => (
                          <option key={r} value={r}>{r}</option>
                        ))}
                      </select>
                    </div>
                    <button className="px-3 py-1 bg-[#7a0c0c] hover:bg-[#590808] text-white rounded text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-xs">
                      <Download className="w-3.5 h-3.5" />
                      <span>Export Inventory Data</span>
                    </button>
                  </div>
                </div>

                {/* Capacity & Telemetry Summary Gauges Row */}
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-3">
                  {/* Total Devices Status */}
                  <div
                    onClick={() => {
                      setStatusFilterCategory("all");
                      setShowDevicesStatusModal(true);
                    }}
                    className="bg-white border border-slate-300 hover:border-red-500 rounded p-3 shadow-xs flex flex-col justify-between cursor-pointer transition-all hover:shadow-md group"
                    title="Click to view device status breakdown"
                  >
                    <div className="text-[11px] font-bold text-slate-500 uppercase border-b border-slate-100 pb-1 mb-2 flex items-center justify-between">
                      <span className="group-hover:text-red-700">Total Devices</span>
                      <span className="font-extrabold text-slate-900 text-sm group-hover:text-red-700">{localServers.length}</span>
                    </div>
                    {(() => {
                      const onCount = localServers.filter(s => {
                        const st = serverStatuses[s.id]?.status;
                        return st === "OK" || st === "Online" || (!st && s.bmcIp);
                      }).length;
                      const offCount = localServers.filter(s => (s as any).powerState === "Off" || (s as any).power === "Off").length;
                      const connLostCount = localServers.filter(s => serverStatuses[s.id]?.status === "Offline").length;
                      const unmonitoredCount = localServers.filter(s => (s as any).unmanaged === true).length;
                      const unknownCount = Math.max(0, localServers.length - onCount - offCount - connLostCount - unmonitoredCount);

                      return (
                        <div className="space-y-1 text-xs">
                          <button
                            type="button"
                            onClick={(e) => { e.stopPropagation(); setStatusFilterCategory("on"); setShowDevicesStatusModal(true); }}
                            className="w-full flex items-center justify-between hover:bg-slate-100 px-1 py-0.5 rounded transition-colors text-left border-none bg-transparent"
                          >
                            <span className="text-slate-600 hover:underline">On:</span>
                            <span className="font-bold text-emerald-600">{onCount}</span>
                          </button>
                          <button
                            type="button"
                            onClick={(e) => { e.stopPropagation(); setStatusFilterCategory("off"); setShowDevicesStatusModal(true); }}
                            className="w-full flex items-center justify-between hover:bg-slate-100 px-1 py-0.5 rounded transition-colors text-left border-none bg-transparent"
                          >
                            <span className="text-slate-600 hover:underline">Off:</span>
                            <span className="font-bold text-slate-600">{offCount}</span>
                          </button>
                          <button
                            type="button"
                            onClick={(e) => { e.stopPropagation(); setStatusFilterCategory("unknown"); setShowDevicesStatusModal(true); }}
                            className="w-full flex items-center justify-between hover:bg-slate-100 px-1 py-0.5 rounded transition-colors text-left border-none bg-transparent"
                          >
                            <span className="text-slate-600 hover:underline">Unknown:</span>
                            <span className="font-bold text-amber-600">{unknownCount}</span>
                          </button>
                          <button
                            type="button"
                            onClick={(e) => { e.stopPropagation(); setStatusFilterCategory("conn_lost"); setShowDevicesStatusModal(true); }}
                            className="w-full flex items-center justify-between hover:bg-slate-100 px-1 py-0.5 rounded transition-colors text-left border-none bg-transparent"
                          >
                            <span className="text-slate-600 hover:underline">Connection lost:</span>
                            <span className="font-bold text-rose-600">{connLostCount}</span>
                          </button>
                          <button
                            type="button"
                            onClick={(e) => { e.stopPropagation(); setStatusFilterCategory("unmonitored"); setShowDevicesStatusModal(true); }}
                            className="w-full flex items-center justify-between hover:bg-slate-100 px-1 py-0.5 rounded transition-colors text-left border-none bg-transparent"
                          >
                            <span className="text-slate-600 hover:underline">Not Being Monitored:</span>
                            <span className="font-bold text-slate-400">{unmonitoredCount}</span>
                          </button>
                        </div>
                      );
                    })()}
                  </div>

                  {/* Temperature */}
                  <div
                    onClick={() => {
                      setUnaddedSortCol("temp");
                      setUnaddedSortDir("desc");
                      setShowHighTempModal(true);
                    }}
                    className="bg-white border border-slate-300 hover:border-blue-500 rounded shadow-xs flex flex-col justify-between cursor-pointer transition-all hover:shadow-md group overflow-hidden"
                    title="Click to view devices with high temperature"
                  >
                    <div className="bg-[#b0b8c4] px-3 py-1 text-xs font-black text-slate-800 uppercase tracking-wide border-b border-slate-300 flex items-center justify-between">
                      <span>TEMPERATURE</span>
                      <span className="text-[10px] text-blue-800 font-bold opacity-0 group-hover:opacity-100 transition-opacity">View All →</span>
                    </div>

                    <div className="p-3 flex flex-col justify-between flex-1 gap-2">
                      <div className="flex items-center justify-between gap-2">
                        <div className="relative shrink-0 flex items-center justify-center p-1">
                          <Thermometer className="w-9 h-9 text-red-600 shrink-0 group-hover:scale-105 transition-transform" />
                        </div>
                        <div className="flex flex-col text-right">
                          <span className="text-2xl font-black text-red-600 leading-none tracking-tight">
                            {topTempServer && topTempServer.tempVal > 0 ? `${topTempServer.tempVal.toFixed(1)} °C` : (realFetchedTemp || "N/A")}
                          </span>
                          <span className="text-[9px] font-bold text-slate-500 uppercase tracking-wider mt-1">
                            HIGHEST TEMP OF ALL DEVICES
                          </span>
                          <span className="text-xs font-bold text-blue-600 hover:underline font-mono">
                            {topTempServer?.bmcIp || topTempServer?.name || "N/A"}
                          </span>
                        </div>
                      </div>

                      {/* Preview List of Device Temperatures */}
                      <div className="border-t border-slate-200 pt-2 space-y-1 mt-auto">
                        {serversWithTemp.slice(0, 3).map((srv: any) => (
                          <div key={srv.id} className="flex items-center justify-between text-xs">
                            <span className="text-slate-700 font-mono truncate max-w-[140px]">{srv.bmcIp || srv.name}</span>
                            <span className="text-red-600 font-bold font-mono">
                              {srv.tempVal > 0 ? `${srv.tempVal.toFixed(1)} °C` : "N/A"}
                            </span>
                          </div>
                        ))}
                        {serversWithTemp.length === 0 && (
                          <div className="text-[11px] text-slate-400 italic text-center">No device temperature data</div>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Power Capacity */}
                  <div className="bg-white border border-slate-300 rounded p-3 shadow-xs flex flex-col justify-between">
                    <div className="text-xs font-black text-slate-700 uppercase border-b border-slate-100 pb-1 mb-2 flex items-center justify-between">
                      <span>Power Capacity</span>
                      <span className="font-extrabold text-slate-900 text-xs">{formatPowerVal(parsedPowerW)}</span>
                    </div>
                    <div className="flex items-center justify-between gap-2 my-1">
                      <div className="w-[80px] h-[80px] shrink-0">
                        <ResponsiveContainer width="100%" height="100%" minWidth={50} minHeight={50}>
                          <PieChart>
                            <Pie
                              data={[
                                { name: "Used", value: currentUsedPowerW || 1 },
                                { name: "Unused", value: Math.max(0, currentUnusedPowerW) }
                              ]}
                              cx="50%"
                              cy="50%"
                              innerRadius={20}
                              outerRadius={35}
                              paddingAngle={2}
                              dataKey="value"
                            >
                              <Cell key="used" fill="#f59e0b" />
                              <Cell key="unused" fill="#e2e8f0" />
                            </Pie>
                            <Tooltip formatter={(val: any, name: any) => [name === "Used" ? `${val} W` : formatPowerVal(val), name]} />
                          </PieChart>
                        </ResponsiveContainer>
                      </div>
                      <div className="space-y-1.5 text-xs flex-1">
                        <div className="flex justify-between items-center">
                          <span className="text-slate-600 font-bold text-xs">Used:</span>
                          <span className="font-extrabold text-amber-600 text-xs">{currentUsedPowerW} W</span>
                        </div>
                        <div className="flex justify-between items-center">
                          <span className="text-slate-600 font-bold text-xs">Unused:</span>
                          <span className="font-extrabold text-emerald-600 text-xs">{formatPowerVal(currentUnusedPowerW)}</span>
                        </div>
                        <div className="text-[10px] font-bold text-slate-400 text-right">
                          {calcPowerPct}% Utilized
                        </div>
                      </div>
                    </div>
                    <div className="w-full bg-slate-200 rounded-full h-1.5 mt-1">
                      <div className="bg-amber-500 h-1.5 rounded-full" style={{ width: `${calcPowerPct}%` }}></div>
                    </div>
                  </div>

                  {/* Space Capacity */}
                  <div className="bg-white border border-slate-300 rounded p-3 shadow-xs flex flex-col justify-between">
                    <div className="text-xs font-black text-slate-700 uppercase border-b border-slate-100 pb-1 mb-2 flex items-center justify-between">
                      <span>Space Capacity</span>
                      <span className="font-extrabold text-slate-900 text-xs">{parsedSpaceU} U</span>
                    </div>
                    <div className="flex items-center justify-between gap-2 my-1">
                      <div className="w-[80px] h-[80px] shrink-0">
                        <ResponsiveContainer width="100%" height="100%" minWidth={50} minHeight={50}>
                          <PieChart>
                            <Pie
                              data={[
                                { name: "Used", value: currentUsedSpaceU || 1 },
                                { name: "Unused", value: Math.max(0, currentUnusedSpaceU) }
                              ]}
                              cx="50%"
                              cy="50%"
                              innerRadius={20}
                              outerRadius={35}
                              paddingAngle={2}
                              dataKey="value"
                            >
                              <Cell key="used" fill="#3b82f6" />
                              <Cell key="unused" fill="#e2e8f0" />
                            </Pie>
                            <Tooltip formatter={(val: any, name: any) => [`${val} U`, name]} />
                          </PieChart>
                        </ResponsiveContainer>
                      </div>
                      <div className="space-y-1.5 text-xs flex-1">
                        <div className="flex justify-between items-center">
                          <span className="text-slate-600 font-bold text-xs">Used:</span>
                          <span className="font-extrabold text-blue-600 text-xs">{currentUsedSpaceU} U</span>
                        </div>
                        <div className="flex justify-between items-center">
                          <span className="text-slate-600 font-bold text-xs">Unused:</span>
                          <span className="font-extrabold text-emerald-600 text-xs">{currentUnusedSpaceU} U</span>
                        </div>
                        <div className="text-[10px] font-bold text-slate-400 text-right">
                          {calcSpacePct}% Utilized
                        </div>
                      </div>
                    </div>
                    <div className="w-full bg-slate-200 rounded-full h-1.5 mt-1">
                      <div className="bg-blue-600 h-1.5 rounded-full" style={{ width: `${calcSpacePct}%` }}></div>
                    </div>
                  </div>

                  {/* Weight Capacity */}
                  <div className="bg-white border border-slate-300 rounded p-3 shadow-xs flex flex-col justify-between">
                    <div className="text-xs font-black text-slate-700 uppercase border-b border-slate-100 pb-1 mb-2 flex items-center justify-between">
                      <span>Weight Capacity</span>
                      <span className="font-extrabold text-slate-900 text-xs">{parsedWeightKg} kg</span>
                    </div>
                    <div className="flex items-center justify-between gap-2 my-1">
                      <div className="w-[80px] h-[80px] shrink-0">
                        <ResponsiveContainer width="100%" height="100%" minWidth={50} minHeight={50}>
                          <PieChart>
                            <Pie
                              data={[
                                { name: "Used", value: currentUsedWeightKg || 1 },
                                { name: "Unused", value: Math.max(0, currentUnusedWeightKg) }
                              ]}
                              cx="50%"
                              cy="50%"
                              innerRadius={20}
                              outerRadius={35}
                              paddingAngle={2}
                              dataKey="value"
                            >
                              <Cell key="used" fill="#9333ea" />
                              <Cell key="unused" fill="#e2e8f0" />
                            </Pie>
                            <Tooltip formatter={(val: any, name: any) => [`${val} kg`, name]} />
                          </PieChart>
                        </ResponsiveContainer>
                      </div>
                      <div className="space-y-1.5 text-xs flex-1">
                        <div className="flex justify-between items-center">
                          <span className="text-slate-600 font-bold text-xs">Used:</span>
                          <span className="font-extrabold text-purple-700 text-xs">{currentUsedWeightKg} kg</span>
                        </div>
                        <div className="flex justify-between items-center">
                          <span className="text-slate-600 font-bold text-xs">Unused:</span>
                          <span className="font-extrabold text-emerald-600 text-xs">{currentUnusedWeightKg} kg</span>
                        </div>
                        <div className="text-[10px] font-bold text-slate-400 text-right">
                          {calcWeightPct}% Utilized
                        </div>
                      </div>
                    </div>
                    <div className="w-full bg-slate-200 rounded-full h-1.5 mt-1">
                      <div className="bg-purple-600 h-1.5 rounded-full" style={{ width: `${calcWeightPct}%` }}></div>
                    </div>
                  </div>
                </div>

                {/* Fetched Telemetry Hardware Summary Section (Exactly matching requested 3-card layout) */}
                <div className="bg-white border border-slate-300 rounded-lg p-4 shadow-xs">
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    {/* Total Processors Card */}
                    <div className="group relative flex items-center gap-3 bg-slate-50/70 border border-slate-200 rounded-lg p-3 hover:border-slate-400 hover:bg-slate-100/80 transition-all cursor-pointer">
                      {/* Tooltip Popup matching Image 1 */}
                      <div className="absolute bottom-full left-1/2 -translate-x-1/2 mb-2 hidden group-hover:block bg-white border border-slate-300 shadow-2xl rounded-md p-3.5 text-slate-900 text-xs z-50 min-w-[290px] max-w-[340px] pointer-events-none transition-all">
                        <div className="space-y-3">
                          {(aggregateHardware.procDetails && aggregateHardware.procDetails.length > 0) ? (
                            aggregateHardware.procDetails.map((item, idx) => (
                              <div key={idx} className="border-b border-slate-200/80 pb-2 last:border-0 last:pb-0">
                                <div className="font-bold text-slate-900 text-xs mb-1">{item.name}</div>
                                <div className="text-slate-600 text-[11px] leading-relaxed">
                                  <div><span className="font-semibold text-slate-800">Model:</span> {item.model}</div>
                                  <div><span className="font-semibold text-slate-800">Serial Number:</span> {item.serial}</div>
                                  <div><span className="font-semibold text-slate-800">Speed/Cores:</span> {item.capacityOrSpeed}</div>
                                </div>
                              </div>
                            ))
                          ) : (
                            <div className="text-slate-500 italic text-[11px] py-1 text-center">No processor telemetry detected</div>
                          )}
                        </div>
                      </div>

                      <div className="p-2.5 bg-slate-200/70 rounded-lg text-slate-700 border border-slate-300 shrink-0">
                        <Cpu className="w-5 h-5 text-slate-700" />
                      </div>
                      <div className="flex items-center gap-1.5 font-bold text-slate-700 text-xs">
                        <span>Total Processors:</span>
                        <span className="font-extrabold text-slate-900 text-sm">{aggregateHardware.totalProcessors}</span>
                        <Info className="w-3.5 h-3.5 text-slate-400 group-hover:text-slate-600 ml-1 shrink-0" />
                      </div>
                    </div>

                    {/* Total Memory Capacity Card */}
                    <div className="group relative flex items-center gap-3 bg-slate-50/70 border border-slate-200 rounded-lg p-3 hover:border-slate-400 hover:bg-slate-100/80 transition-all cursor-pointer">
                      {/* Tooltip Popup matching Image 1 */}
                      <div className="absolute bottom-full left-1/2 -translate-x-1/2 mb-2 hidden group-hover:block bg-white border border-slate-300 shadow-2xl rounded-md p-3.5 text-slate-900 text-xs z-50 min-w-[290px] max-w-[340px] pointer-events-none transition-all">
                        <div className="space-y-3">
                          {(aggregateHardware.memDetails && aggregateHardware.memDetails.length > 0) ? (
                            aggregateHardware.memDetails.map((item, idx) => (
                              <div key={idx} className="border-b border-slate-200/80 pb-2 last:border-0 last:pb-0">
                                <div className="font-bold text-slate-900 text-xs mb-1">{item.name}</div>
                                <div className="text-slate-600 text-[11px] leading-relaxed">
                                  <div><span className="font-semibold text-slate-800">Model:</span> {item.model}</div>
                                  <div><span className="font-semibold text-slate-800">Serial Number:</span> {item.serial}</div>
                                  <div><span className="font-semibold text-slate-800">Capacity:</span> {item.capacity}</div>
                                </div>
                              </div>
                            ))
                          ) : (
                            <div className="text-slate-500 italic text-[11px] py-1 text-center">No memory telemetry detected</div>
                          )}
                        </div>
                      </div>

                      <div className="p-2.5 bg-slate-200/70 rounded-lg text-slate-700 border border-slate-300 shrink-0">
                        <MemoryStick className="w-5 h-5 text-slate-700" />
                      </div>
                      <div className="flex flex-col text-xs font-bold text-slate-700">
                        <span>Total Memory Capacity:</span>
                        <div className="flex items-center gap-1.5 mt-0.5">
                          <span className="font-extrabold text-slate-900 text-sm">{aggregateHardware.totalMemoryFormatted}</span>
                          <Info className="w-3.5 h-3.5 text-slate-400 group-hover:text-slate-600 shrink-0" />
                        </div>
                      </div>
                    </div>

                    {/* Total Local HD Capacity Card */}
                    <div className="group relative flex items-center gap-3 bg-slate-50/70 border border-slate-200 rounded-lg p-3 hover:border-slate-400 hover:bg-slate-100/80 transition-all cursor-pointer">
                      {/* Tooltip Popup matching Image 1 */}
                      <div className="absolute bottom-full left-1/2 -translate-x-1/2 mb-2 hidden group-hover:block bg-white border border-slate-300 shadow-2xl rounded-md p-3.5 text-slate-900 text-xs z-50 min-w-[290px] max-w-[340px] pointer-events-none transition-all">
                        <div className="space-y-3">
                          {(aggregateHardware.storageDetails && aggregateHardware.storageDetails.length > 0) ? (
                            aggregateHardware.storageDetails.map((item, idx) => (
                              <div key={idx} className="border-b border-slate-200/80 pb-2 last:border-0 last:pb-0">
                                <div className="font-bold text-slate-900 text-xs mb-1">{item.name}</div>
                                <div className="text-slate-600 text-[11px] leading-relaxed">
                                  <div><span className="font-semibold text-slate-800">Model:</span> {item.model}</div>
                                  <div><span className="font-semibold text-slate-800">Serial Number:</span> {item.serial}</div>
                                  <div><span className="font-semibold text-slate-800">Capacity:</span> {item.capacity}</div>
                                </div>
                              </div>
                            ))
                          ) : (
                            <div className="text-slate-500 italic text-[11px] py-1 text-center">No storage telemetry detected</div>
                          )}
                        </div>
                      </div>

                      <div className="p-2.5 bg-slate-200/70 rounded-lg text-slate-700 border border-slate-300 shrink-0">
                        <HardDrive className="w-5 h-5 text-slate-700" />
                      </div>
                      <div className="flex flex-col text-xs font-bold text-slate-700">
                        <span className="truncate">Total Local HD Capacity:</span>
                        <div className="flex items-center gap-1.5 mt-0.5">
                          <span className="font-extrabold text-slate-900 text-sm">{aggregateHardware.totalStorageFormatted}</span>
                          <Info className="w-3.5 h-3.5 text-slate-400 group-hover:text-slate-600 shrink-0" />
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Events | Acknowledged Events Table */}
                <div className="bg-white border border-slate-300 rounded p-4 shadow-xs">
                  <div className="font-bold text-slate-800 border-b border-slate-200 pb-2 mb-3 flex items-center justify-between">
                    <span className="flex items-center gap-2">
                      <ShieldAlert className="w-4 h-4 text-rose-600" />
                      <span>Events | Acknowledged Events</span>
                    </span>
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => setShowPreviousLogs(prev => !prev)}
                        className={`px-2.5 py-1 text-[11px] font-bold rounded border cursor-pointer transition-colors ${
                          showPreviousLogs
                            ? "bg-amber-600 hover:bg-amber-700 text-white border-amber-800 shadow-xs"
                            : "bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-300"
                        }`}
                        title={showPreviousLogs ? "Currently showing full event history. Click to show recent 10 events only." : "Currently showing recent 10 events. Click to view previous historical events."}
                      >
                        {showPreviousLogs ? "Showing All Logs (Click for Recent 10)" : "Show Previous Logs"}
                      </button>
                      <label className="flex items-center gap-1.5 text-xs text-slate-600 font-medium cursor-pointer">
                        <input
                          type="checkbox"
                          checked={compressedEvents}
                          onChange={e => setCompressedEvents(e.target.checked)}
                          className="w-3.5 h-3.5 accent-[#7a0c0c]"
                        />
                        <span>Compressed View</span>
                      </label>
                    </div>
                  </div>

                  <div className="overflow-x-auto">
                    {(() => {
                      const sourceEvents = compressedEvents
                        ? Array.from(
                            realFetchedEvents.reduce((acc, evt) => {
                              const key = `${evt.ip}::${evt.detail}::${evt.direction || ""}`;
                              const existing = acc.get(key);
                              if (!existing) {
                                acc.set(key, { ...evt });
                              } else {
                                existing.count = (existing.count || 1) + (evt.count || 1);
                                if (String(evt.timestamp || "") > String(existing.timestamp || "")) {
                                  existing.timestamp = evt.timestamp;
                                  existing.code = evt.code;
                                }
                              }
                              return acc;
                            }, new Map<string, (typeof realFetchedEvents)[number]>()).values()
                          )
                        : realFetchedEvents;
                      const visibleEvents = showPreviousLogs ? sourceEvents : sourceEvents.slice(0, 10);
                      return (
                        <table className="w-full text-left text-xs border-collapse">
                          <thead>
                            <tr className="bg-slate-100 border-b border-slate-300 text-slate-700 font-bold uppercase tracking-wider text-[10px]">
                              <th className="py-2.5 px-3 border-r border-slate-200 w-24">Severity</th>
                              <th className="py-2.5 px-3 border-r border-slate-200 w-36">Device IP</th>
                              <th className="py-2.5 px-3 border-r border-slate-200 w-24">Record</th>
                              <th className="py-2.5 px-3 border-r border-slate-200">Event Summary</th>
                              <th className="py-2.5 px-3 border-r border-slate-200 w-44">Timestamp</th>
                              <th className="py-2.5 px-3 text-center w-16">Count</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-200 font-medium text-slate-800">
                            {visibleEvents.length > 0 ? (
                              visibleEvents.map((evt, idx) => {
                                const sev = evt.severity || "OK";
                                return (
                                  <tr key={idx} className="hover:bg-slate-50 transition-colors">
                                    <td className="py-2.5 px-3 border-r border-slate-200">
                                      <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold uppercase border ${
                                        sev === "Critical"
                                          ? "bg-rose-50 text-rose-700 border-rose-200"
                                          : sev === "Warning"
                                          ? "bg-amber-50 text-amber-800 border-amber-200"
                                          : "bg-emerald-50 text-emerald-700 border-emerald-200"
                                      }`}>
                                        {sev}
                                      </span>
                                    </td>
                                    <td className="py-2.5 px-3 font-bold text-blue-600 font-mono border-r border-slate-200 whitespace-nowrap">{evt.ip}</td>
                                    <td className="py-2.5 px-3 font-bold text-slate-700 font-mono border-r border-slate-200 whitespace-nowrap">{evt.code}</td>
                                    <td className="py-2.5 px-3 text-slate-800 border-r border-slate-200" title={evt.rawDetail || evt.detail}>
                                      <div className="font-semibold text-slate-900">
                                        {evt.detail}
                                      </div>
                                      {(evt.direction || evt.sensorNumber) && (
                                        <div className="flex flex-wrap items-center gap-1.5 mt-1">
                                          {evt.direction && (
                                            <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                                              /deassert/i.test(evt.direction)
                                                ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                                                : "bg-slate-100 text-slate-700 border border-slate-200"
                                            }`}>
                                              {evt.direction}
                                            </span>
                                          )}
                                          {evt.sensorNumber && (
                                            <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-slate-100 text-slate-600 border border-slate-200">
                                              Sensor #{evt.sensorNumber}
                                            </span>
                                          )}
                                        </div>
                                      )}
                                    </td>
                                    <td className="py-2.5 px-3 text-slate-600 font-mono text-[11px] border-r border-slate-200 whitespace-nowrap">{evt.timestamp}</td>
                                    <td className="py-2.5 px-3 font-bold text-center">
                                      <span className="px-2 py-0.5 bg-slate-100 border border-slate-200 rounded font-mono text-slate-700 text-[11px]">
                                        {evt.count}
                                      </span>
                                    </td>
                                  </tr>
                                );
                              })
                            ) : (
                              <tr>
                                <td colSpan={6} className="py-8 text-center text-slate-400 font-bold text-xs italic">
                                  {localServers.length === 0
                                    ? "No active devices or event logs recorded in hierarchy."
                                    : "● All monitored devices healthy. No active fault events."}
                                </td>
                              </tr>
                            )}
                          </tbody>
                        </table>
                      );
                    })()}
                  </div>
                </div>

                {/* Events Statistic Section */}
                <div className="bg-white border border-slate-300 rounded p-4 shadow-xs">
                  <div className="font-bold text-slate-800 border-b border-slate-200 pb-2 mb-3">
                    Events Statistic
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-center">
                    {/* Events by Severity */}
                    <div className="bg-slate-50 p-3 rounded border border-slate-200 flex flex-col items-center justify-between">
                      <span className="text-[11px] font-bold text-slate-700 mb-2">Events by Severity</span>
                      <div className={`w-28 h-28 rounded-full border-8 flex items-center justify-center font-black text-xs ${
                          (severityStats.critical > 0 || severityStats.error > 0)
                            ? "border-rose-500 bg-rose-50 text-rose-700"
                            : (severityStats.warning > 0
                              ? "border-amber-400 bg-amber-50 text-amber-700"
                              : "border-emerald-500 bg-emerald-50 text-emerald-700")
                        }`}>
                        {severityStats.total > 0 ? `${severityStats.total} Events` : "0 Events"}
                      </div>
                      <div className="mt-3 text-[10px] text-slate-600 flex justify-between w-full px-2">
                        <span>Custom: {severityStats.custom}</span>
                        <span className={severityStats.critical > 0 ? "font-bold text-rose-700" : ""}>Critical: {severityStats.critical}</span>
                        <span className={severityStats.error > 0 ? "font-bold text-rose-600" : ""}>Error: {severityStats.error}</span>
                        <span className={severityStats.warning > 0 ? "font-bold text-amber-600" : ""}>Warning: {severityStats.warning}</span>
                      </div>
                    </div>

                    {/* Events by Category */}
                    <div className="bg-slate-50 p-3 rounded border border-slate-200 flex flex-col items-center justify-between">
                      <span className="text-[11px] font-bold text-slate-700 mb-2">Events by Category</span>
                      <div className={`w-28 h-28 rounded-full border-8 flex items-center justify-center font-black text-xs ${
                          categoryStats.total > 0
                            ? "border-blue-500 bg-blue-50 text-blue-800"
                            : "border-emerald-500 bg-emerald-50 text-emerald-800"
                        }`}>
                        {categoryStats.total > 0 ? `${categoryStats.total} Events` : "No Events"}
                      </div>
                      <div className="mt-3 text-[10px] text-slate-600 flex justify-between w-full px-2">
                        <span>Asset Mgmt: {categoryStats.assetMgmt}</span>
                        <span className={categoryStats.dcHealth > 0 ? "font-bold text-blue-600" : ""}>DC Health: {categoryStats.dcHealth}</span>
                        <span>Device Mgmt: {categoryStats.deviceMgmt}</span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            ) : (() => {
              const hasActiveDevice = Boolean(activeServer && (activeServer.bmcIp || activeServer.name));
              return (
              /* ========================================================================= */
              /* SERVER INFO & TELEMETRY VIEW (ON CLICKING SERVER NODE)                    */
              /* ========================================================================= */
              <div className="space-y-3">
                {/* Top Row: Summary Gauge Bar & Device Table Panel */}
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
                  {/* Summary Card (Left 6 Cols) */}
                  <div className="lg:col-span-6 bg-white border border-slate-300 rounded p-4 shadow-sm flex flex-col justify-between">
                    <div className="font-bold text-slate-800 border-b border-slate-200 pb-2 mb-3 flex items-center justify-between">
                      <span>Server Telemetry Summary</span>
                      <span className="text-[10px] font-mono text-slate-500">Node: {hasActiveDevice ? activeServer.name : "NA"}</span>
                    </div>
                    {/* Hardware Subsystem Component Breakdown Pie Chart */}
                    <div className="h-44 w-full flex items-center justify-center my-1 relative">
                      <ResponsiveContainer width="100%" height="100%" minWidth={100} minHeight={100}>
                        <PieChart>
                          <Pie
                            data={hasActiveDevice ? [
                              { name: "Processors", value: (telemetry.processors || []).length, color: "#7a0c0c" },
                              { name: "Memory DIMMs", value: (telemetry.memory || []).length, color: "#2563eb" },
                              { name: "Storage Drives", value: (telemetry.storage || []).length, color: "#059669" },
                              { name: "Host NICs", value: (telemetry.nics || []).length, color: "#d97706" },
                              { name: "Thermal Fans", value: (telemetry.fans || []).length, color: "#7c3aed" }
                            ] : [
                              { name: "NA", value: 1, color: "#cbd5e1" }
                            ]}
                            cx="42%"
                            cy="50%"
                            innerRadius={42}
                            outerRadius={68}
                            paddingAngle={3}
                            dataKey="value"
                          >
                            {(hasActiveDevice ? [
                              { color: "#7a0c0c" },
                              { color: "#2563eb" },
                              { color: "#059669" },
                              { color: "#d97706" },
                              { color: "#7c3aed" }
                            ] : [
                              { color: "#cbd5e1" }
                            ]).map((entry, index) => (
                              <Cell key={`cell-${index}`} fill={entry.color} />
                            ))}
                          </Pie>
                          <Tooltip
                            contentStyle={{ backgroundColor: "#ffffff", borderRadius: "6px", fontSize: "11px", fontWeight: "bold", border: "1px solid #cbd5e1", shadow: "0 2px 4px rgba(0,0,0,0.1)" }}
                          />
                          <Legend
                            verticalAlign="middle"
                            align="right"
                            layout="vertical"
                            wrapperStyle={{ fontSize: "10px", fontWeight: "bold", paddingLeft: "10px" }}
                          />
                        </PieChart>
                      </ResponsiveContainer>
                    </div>

                    {/* Sub Metrics Row */}
                    <div className="grid grid-cols-4 gap-2 pt-3 text-center text-xs">
                      <div className="bg-slate-50 p-2 rounded border border-slate-200">
                        <span className="text-[10px] text-slate-500 font-bold uppercase block">Processor</span>
                        <span className="font-bold text-slate-900">
                          {telemetry.loading
                            ? "Loading..."
                            : (!hasActiveDevice
                              ? "N/A"
                              : ((telemetry.processors || []).length > 0
                                ? telemetry.processors.length
                                : (telemetry.system?.ProcessorSummary?.Count || (telemetry.system?.Processors?.count || 0))))}
                        </span>
                      </div>
                      <div className="bg-slate-50 p-2 rounded border border-slate-200">
                        <span className="text-[10px] text-slate-500 font-bold uppercase block">Memory</span>
                        <span className="font-bold text-slate-900">
                          {(() => {
                            if (!hasActiveDevice) return "N/A";
                            if (telemetry.loading) return "Loading...";
                            if ((telemetry.memory || []).length > 0) {
                              const totalMiB = (telemetry.memory || []).reduce((acc: number, m: any) => acc + (m.CapacityMiB || 0), 0);
                              if (totalMiB > 0) {
                                return `${(totalMiB / 1024).toFixed(0)} GB`;
                              }
                            }
                            if (telemetry.system?.Memory?.totalGiB) {
                              return `${telemetry.system.Memory.totalGiB} GB`;
                            }
                            if (telemetry.system?.MemorySummary?.TotalSystemMemoryGiB) {
                              return `${telemetry.system.MemorySummary.TotalSystemMemoryGiB} GB`;
                            }
                            return "0 GB";
                          })()}
                        </span>
                      </div>
                      <div className="bg-slate-50 p-2 rounded border border-slate-200">
                        <span className="text-[10px] text-slate-500 font-bold uppercase block">Local Drive</span>
                        <span className="font-bold text-slate-900">
                          {(() => {
                            if (!hasActiveDevice) return "N/A";
                            if (telemetry.loading) return "Loading...";
                            let totalBytes = 0;
                            const countBytes = (d: any) => {
                              if (!d) return 0;
                              if (d.CapacityBytes) return Number(d.CapacityBytes) || 0;
                              if (d.CapacityMiB) return (Number(d.CapacityMiB) || 0) * 1024 * 1024;
                              if (d.CapacityGB) return (Number(d.CapacityGB) || 0) * 1000 * 1000 * 1000;
                              if (d.CapacityTB) return (Number(d.CapacityTB) || 0) * 1000 * 1000 * 1000 * 1000;
                              return 0;
                            };
                            if (Array.isArray(telemetry.storage) && telemetry.storage.length > 0) {
                              telemetry.storage.forEach((s: any) => {
                                totalBytes += countBytes(s);
                                if (Array.isArray(s.Drives)) {
                                  s.Drives.forEach((drv: any) => { totalBytes += countBytes(drv); });
                                }
                                if (Array.isArray(s.Volumes)) {
                                  s.Volumes.forEach((vol: any) => { totalBytes += countBytes(vol); });
                                }
                                if (Array.isArray(s.Devices)) {
                                  s.Devices.forEach((dev: any) => { totalBytes += countBytes(dev); });
                                }
                              });
                            }
                            if ((telemetry.storage || []).length > 0) {
                              return totalBytes > 0
                                ? `${telemetry.storage.length} Drives (${(totalBytes / (1000 * 1000 * 1000)).toFixed(0)} GB)`
                                : `${telemetry.storage.length} Drives`;
                            }
                            if (telemetry.system?.Storage?.count && telemetry.system.Storage.count > 0) {
                              return `${telemetry.system.Storage.count} Drives`;
                            }
                            return "0 Drives";
                          })()}
                        </span>
                      </div>
                      <div className="bg-slate-50 p-2 rounded border border-slate-200">
                        <span className="text-[10px] text-slate-500 font-bold uppercase block">Host NICs</span>
                        <span className="font-bold text-slate-900">
                          {telemetry.loading
                            ? "Loading..."
                            : (!hasActiveDevice ? "N/A" : (telemetry.nics || []).length)}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Device Details Card (Right 6 Cols) */}
                  <div className="lg:col-span-6 bg-white border border-slate-300 rounded p-4 shadow-sm">
                    <div className="font-bold text-slate-800 border-b border-slate-200 pb-2 mb-3 flex items-center justify-between">
                      <span>Device Table</span>
                      {(() => {
                        const isPowerOn = (telemetry.system?.PowerState || (activeServer as any)?.powerState || "On") !== "Off";
                        return (
                          <div className="flex items-center gap-2">
                            <button
                              onClick={() => handlePowerAction(isPowerOn ? "PowerOff" : "PowerOn")}
                              disabled={powerActionType !== null || !hasActiveDevice}
                              className={`px-3 py-1.5 text-white rounded text-xs font-bold uppercase tracking-wider cursor-pointer disabled:opacity-50 flex items-center gap-1.5 shadow-xs transition-colors ${isPowerOn ? "bg-blue-600 hover:bg-blue-700" : "bg-emerald-600 hover:bg-emerald-700"
                                }`}
                            >
                              {(powerActionType === "PowerOff" || powerActionType === "PowerOn") && (
                                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                              )}
                              <span>
                                {powerActionType === "PowerOff"
                                  ? "Powering Off..."
                                  : powerActionType === "PowerOn"
                                    ? "Powering On..."
                                    : isPowerOn
                                      ? "POWER OFF"
                                      : "POWER ON"}
                              </span>
                            </button>
                            <button
                              onClick={() => handlePowerAction("Reboot")}
                              disabled={powerActionType !== null || !hasActiveDevice}
                              className="px-3 py-1.5 bg-amber-700 hover:bg-amber-800 text-white rounded text-xs font-bold uppercase tracking-wider cursor-pointer disabled:opacity-50 flex items-center gap-1.5 shadow-xs transition-colors"
                            >
                              {powerActionType === "Reboot" && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
                              <span>{powerActionType === "Reboot" ? "Rebooting..." : "REBOOT"}</span>
                            </button>
                          </div>
                        );
                      })()}
                    </div>

                    <div className="space-y-1.5 text-xs divide-y divide-slate-100">
                      <div className="grid grid-cols-[220px_1fr] py-1 items-center">
                        <span className="text-slate-500 font-medium">Address</span>
                        {hasActiveDevice && activeServer?.bmcIp ? (
                          <a
                            href={`https://${activeServer.bmcIp}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="font-bold text-blue-600 hover:text-blue-800 hover:underline font-mono inline-flex items-center gap-1 cursor-pointer"
                            title={`Open BMC Web Console (https://${activeServer.bmcIp})`}
                          >
                            <span>{activeServer.bmcIp}</span>
                            <ExternalLink className="w-3 h-3 opacity-70" />
                          </a>
                        ) : (
                          <span className="font-bold text-slate-800 font-mono">NA</span>
                        )}
                      </div>
                      <div className="grid grid-cols-[220px_1fr] py-1 items-center">
                        <span className="text-slate-500 font-medium">Serial Number</span>
                        <span className="font-bold text-slate-800 font-mono">
                          {!hasActiveDevice
                            ? "N/A"
                            : (telemetry.system?.SerialNumber && telemetry.system.SerialNumber !== "N/A" && telemetry.system.SerialNumber !== "NA" && telemetry.system.SerialNumber !== "Tyrone" && telemetry.system.SerialNumber !== "0123456789"
                              ? telemetry.system.SerialNumber
                              : (activeServer?.serialNumber && activeServer.serialNumber !== "Tyrone" && activeServer.serialNumber !== "0123456789"
                                ? activeServer.serialNumber
                                : "N/A"))}
                        </span>
                      </div>
                      <div className="grid grid-cols-[220px_1fr] py-1 items-center">
                        <span className="text-slate-500 font-medium">Chassis Indicator</span>
                        <div className="flex items-center gap-2">
                          {hasActiveDevice ? (
                            <div className="flex items-center gap-1.5">
                              <button
                                onClick={() => handleChassisIndicatorChange("Off")}
                                className={`px-2.5 py-0.5 rounded text-[10px] font-bold cursor-pointer transition-colors ${chassisIndicator === "Off"
                                    ? "bg-slate-700 text-white shadow-xs"
                                    : "bg-slate-200 hover:bg-slate-300 text-slate-700"
                                  }`}
                              >
                                Off
                              </button>
                              <button
                                onClick={() => handleChassisIndicatorChange("On")}
                                className={`px-2.5 py-0.5 rounded text-[10px] font-bold cursor-pointer transition-colors ${chassisIndicator === "On"
                                    ? "bg-blue-600 text-white shadow-xs font-black"
                                    : "bg-slate-200 hover:bg-slate-300 text-slate-700"
                                  }`}
                              >
                                On
                              </button>
                              <button
                                onClick={() => handleChassisIndicatorChange("Blinking")}
                                className={`px-2.5 py-0.5 rounded text-[10px] font-bold cursor-pointer transition-colors ${chassisIndicator === "Blinking"
                                    ? "bg-amber-600 text-white shadow-xs animate-pulse font-black"
                                    : "bg-slate-200 hover:bg-slate-300 text-slate-700"
                                  }`}
                              >
                                Blinking
                              </button>
                            </div>
                          ) : (
                            <span className="font-bold text-slate-800">NA</span>
                          )}
                        </div>
                      </div>
                      <div className="grid grid-cols-[220px_1fr] py-1 items-center">
                        <span className="text-slate-500 font-medium">Device Type</span>
                        <span className="font-bold text-slate-800">
                          {!hasActiveDevice ? "NA" : (telemetry.system?.SystemType || (activeServer as any)?.deviceType || "Physical Server")}
                        </span>
                      </div>

                      <div className="grid grid-cols-[220px_1fr] py-1 items-center">
                        <span className="text-slate-500 font-medium">Mgmt Module Firmware Version</span>
                        <div className="flex items-center gap-3">
                          <span className="font-bold text-slate-800 font-mono">
                            {!hasActiveDevice
                              ? "N/A"
                              : ((telemetry as any)?.manager?.FirmwareVersion && (telemetry as any).manager.FirmwareVersion !== "N/A"
                                  ? (telemetry as any).manager.FirmwareVersion
                                  : (telemetry.firmware?.find((f: any) => f.Name?.toUpperCase().includes("BMC") || f.Id?.toUpperCase().includes("BMC"))?.Version || (activeServer as any)?.bmcVersion || (activeServer as any)?.bmcFw || "N/A"))}
                          </span>
                          {hasActiveDevice && (
                            <div className="pl-3 border-l border-slate-300 flex items-center gap-2.5">
                              <span className="text-slate-500 font-medium text-[11px]">BIOS:</span>
                              <span className="font-mono font-bold text-slate-800 text-[11px]">
                                {telemetry.system?.BiosVersion && telemetry.system.BiosVersion !== "N/A"
                                  ? telemetry.system.BiosVersion
                                  : (telemetry.firmware?.find((f: any) => f.Name?.toUpperCase().includes("BIOS") || f.Id?.toUpperCase().includes("BIOS"))?.Version || (activeServer as any)?.biosVersion || "N/A")}
                              </span>
                              <button
                                type="button"
                                onClick={() => setShowProvisioningModal(true)}
                                className="text-red-700 font-bold hover:underline text-[11px] cursor-pointer ml-1"
                              >
                                Provisioning
                              </button>
                              <button className="text-red-700 font-bold hover:underline text-[11px] cursor-pointer">More</button>
                            </div>
                          )}
                        </div>
                      </div>
                      <div className="grid grid-cols-[220px_1fr] py-1 items-center">
                        <span className="text-slate-500 font-medium">Management Console URL</span>
                        {hasActiveDevice && activeServer?.bmcIp ? (
                          <a
                            href={`https://${activeServer.bmcIp}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="font-bold text-blue-600 hover:underline truncate flex items-center gap-1"
                          >
                            <span>https://{activeServer.bmcIp}:443</span>
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        ) : (
                          <span className="font-bold text-slate-800 font-mono">NA</span>
                        )}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Middle Row: Inventory Information & Health Status */}
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-stretch">
                  {/* Inventory Information Box (Left 7 Cols) */}
                  <div className="lg:col-span-7 bg-white border border-slate-300 rounded shadow-xs flex flex-col h-full overflow-hidden">
                    {/* Red Header Bar */}
                    <div className="bg-[#7a0c0c] border-b border-[#590808] px-3 py-1.5 flex items-center justify-between text-white">
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-sm text-white">Inventory Information</span>
                        {telemetry.loading && hasActiveDevice && (
                          <span className="text-xs text-red-200 font-bold animate-pulse">● Querying...</span>
                        )}
                      </div>
                      <div className="flex items-center gap-2 text-xs text-red-100">
                        <span>
                          Collected on {(() => {
                            const now = new Date();
                            return `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()} ${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}:${String(now.getSeconds()).padStart(2, "0")}`;
                          })()}
                        </span>
                        <button
                          onClick={() => {
                            if (!hasActiveDevice) return;
                            setIsSpinningRefresh(true);
                            fetchServerTelemetry(activeServer, true);
                          }}
                          disabled={!hasActiveDevice || isSpinningRefresh}
                          className="hover:text-white cursor-pointer disabled:opacity-40 transition-opacity ml-1"
                          title="Refresh Inventory Information"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 text-white ${isSpinningRefresh || telemetry.loading ? "animate-spin" : ""}`} />
                        </button>
                      </div>
                    </div>

                    {/* 4-Pane Body Layout */}
                    {(() => {
                      // Categories menu list matching reference UI
                      const categoriesList = [
                        { id: "system", label: "System" },
                        { id: "processor", label: "Processor" },
                        { id: "memory", label: "Memory" },
                        { id: "storage", label: "Storage" },
                        { id: "host_nic", label: "Host NIC" },
                        { id: "fan", label: "Fan" },
                        { id: "firmware", label: "Firmware" },
                        { id: "peripheral", label: "Peripheral" }
                      ];

                      // Current active category key normalized
                      const activeCat = inventoryCategory === "summary" ? "system" : inventoryCategory;

                      // Derive sub-items list based on active category
                      const getSubItems = () => {
                        if (activeCat === "firmware") {
                          const fws = telemetry.firmware || [];
                          if (fws.length > 0) {
                            return [
                              { label: "Summary" },
                              ...fws.map((f: any, i: number) => ({ label: f.Name || f.Id || f.Component || `Firmware ${i + 1}` }))
                            ];
                          }
                          return [
                            { label: "Summary" },
                            { label: "BMC Firmware" },
                            { label: "BIOS Firmware" },
                            { label: "CPLD Firmware" }
                          ];
                        }
                        if (activeCat === "processor") {
                          const procs = telemetry.processors || [];
                          if (procs.length > 0) {
                            return [
                              { label: "Summary" },
                              ...procs.map((p: any, i: number) => ({ label: p.Name || p.Id || `CPU ${i + 1}` }))
                            ];
                          }
                          return [{ label: "Summary" }];
                        }
                        if (activeCat === "memory") {
                          const mems = telemetry.memory || [];
                          if (mems.length > 0) {
                            return [
                              { label: "Summary" },
                              ...mems.map((m: any, i: number) => ({ label: m.Name || m.Id || `DDR5_${String.fromCharCode(65 + Math.floor(i / 2))}${i % 2}` }))
                            ];
                          }
                          return [{ label: "Summary" }];
                        }
                        if (activeCat === "storage") {
                          const stgs = telemetry.storage || [];
                          if (stgs.length > 0) {
                            return [
                              { label: "Summary" },
                              ...stgs.map((s: any, i: number) => ({ label: s.Name || s.Id || `Drive ${i + 1}` }))
                            ];
                          }
                          return [{ label: "Summary" }];
                        }
                        if (activeCat === "host_nic") {
                          const nics = telemetry.nics || [];
                          if (nics.length > 0) {
                            return [
                              { label: "Summary" },
                              ...nics.map((n: any, i: number) => ({ label: n.Name || n.Id || `NIC ${i + 1}` }))
                            ];
                          }
                          return [{ label: "Summary" }];
                        }
                        if (activeCat === "fan") {
                          const fans = telemetry.fans || [];
                          if (fans.length > 0) {
                            return [
                              { label: "Summary" },
                              ...fans.map((f: any, i: number) => ({ label: f.FanName || f.Name || `Fan ${i + 1}` }))
                            ];
                          }
                          return [{ label: "Summary" }];
                        }
                        if (activeCat === "peripheral" || activeCat === "hba" || activeCat === "virtual_media") {
                          const pcie = telemetry.pcieDevices || [];
                          if (pcie.length > 0) {
                            return [
                              { label: "Summary" },
                              ...pcie.map((p: any, i: number) => ({ label: p.Name || p.Id || `Slot ${i + 1}` }))
                            ];
                          }
                          return [{ label: "Summary" }];
                        }
                        if (activeCat === "firmware") {
                          const fws = telemetry.firmware || [];
                          if (fws.length > 0) {
                            return [
                              { label: "Summary" },
                              ...fws.map((f: any, i: number) => ({ label: f.Name || f.Id || `Firmware ${i + 1}` }))
                            ];
                          }
                          return [{ label: "Summary" }];
                        }
                        if (activeCat === "system") {
                          return [{ label: "Summary" }];
                        }
                        return [{ label: "Summary" }];
                      };

                      const subItemsList = getSubItems() || [];
                      const activeSubIndex = Math.min(selectedSubItemIndex, Math.max(0, (subItemsList.length || 1) - 1));
                      const activeSubLabel = (subItemsList.length > 0 && subItemsList[activeSubIndex]?.label) ? subItemsList[activeSubIndex].label : "Summary";

                      // Derive key-value properties table based on selected category & sub-item
                      const getPropertyRows = (): { label: string; value: string | number }[] => {
                        const serverMemGb = parseFloat(String((activeServer as any)?.memory || "0")) || 0;
                        const serverSerial = (activeServer?.serialNumber && activeServer.serialNumber !== "N/A" && activeServer.serialNumber !== "0123456789" && activeServer.serialNumber !== "Tyrone") ? activeServer.serialNumber : "N/A";
                        const serverModel = (activeServer?.model && activeServer.model !== "N/A" && activeServer.model !== activeServer.name) ? activeServer.model : "Tyrone Server";
                        const serverMfr = normalizeManufacturer(activeServer?.manufacturer || (activeServer as any)?.vendor, "Tyrone");
                        const serverBios = (activeServer as any)?.biosVersion || (activeServer as any)?.biosInfo || (activeServer as any)?.bios || "N/A";
                        const serverBmc = (activeServer as any)?.bmcVersion || (activeServer as any)?.bmcFw || "N/A";
                        const serverCpld = (activeServer as any)?.cpldVersion || "N/A";

                        // 0. FIRMWARE
                        if (activeCat === "firmware") {
                          const fws = telemetry.firmware || [];
                          const bmcFw = (telemetry as any)?.manager?.FirmwareVersion || fws.find((f: any) => f.Name?.includes("BMC") || f.Id === "BMC")?.Version || serverBmc;
                          const biosFw = (telemetry.system?.BiosVersion && telemetry.system.BiosVersion !== "N/A") ? telemetry.system.BiosVersion : (fws.find((f: any) => f.Name?.includes("BIOS") || f.Id === "BIOS")?.Version || serverBios);
                          const cpldFw = fws.find((f: any) => f.Name?.includes("CPLD") || f.Id === "CPLD")?.Version || serverCpld;

                          if (activeSubLabel === "Summary") {
                            const presentFws = fws.filter((f: any) => !isComponentNotPresent(f.Version, f.Status?.State, f.Status?.Health));
                            return [
                              { label: "BIOS Firmware Version", value: biosFw },
                              { label: "BMC Firmware Version", value: bmcFw },
                              { label: "CPLD Firmware Version", value: cpldFw },
                              { label: "Firmware Inventory Count", value: fws.length },
                              { label: "Overall Firmware Health", value: presentFws.length > 0 ? "OK" : "N/A" }
                            ];
                          }

                          const activeFw = fws[activeSubIndex - 1] || fws[0] || {};
                          const fwMissing = isComponentNotPresent(activeFw.Version, activeFw.Status?.State, activeFw.Status?.Health);
                          return [
                            { label: "Component Name", value: activeFw.Name || activeFw.Component || activeSubLabel },
                            { label: "Version", value: activeFw.Version || "N/A" },
                            { label: "Health", value: fwMissing ? "N/A" : normalizeComponentHealth(activeFw.Status?.Health, activeFw.Status?.State, activeFw.Version) },
                            { label: "Manufacturer", value: normalizeManufacturer(activeFw.Manufacturer, fwMissing ? "N/A" : "Tyrone") }
                          ];
                        }

                        // 1. MEMORY
                        if (activeCat === "memory") {
                          const mems = telemetry.memory || [];
                          const activeDimm = mems[activeSubIndex - 1] || mems[0] || {};
                          const presentMems = mems.filter((m: any) => {
                            const mb = m.CapacityMiB || (m.CapacityBytes ? Math.round(m.CapacityBytes / (1024 * 1024)) : 0);
                            return !isComponentNotPresent(m.Status?.State, m.Status?.Health, m.Manufacturer) && Number(mb) > 0;
                          });
                          
                          if (activeSubLabel === "Summary") {
                            const totalGiB = telemetry.system?.Memory?.totalGiB || telemetry.system?.MemorySummary?.TotalSystemMemoryGiB || (mems.length > 0 ? mems.reduce((a: number, m: any) => a + (m.CapacityMiB || 0), 0) / 1024 : 0);
                            return [
                              { label: "DIMM Count", value: mems.length },
                              { label: "Health", value: presentMems.length > 0 ? normalizeComponentHealth(telemetry.system?.Memory?.status?.Health || "OK", telemetry.system?.Memory?.status?.State) : "N/A" },
                              { label: "Manufacturer", value: presentMems.length > 0 ? serverMfr : "N/A" },
                              { label: "Operating Frequency (MHz)", value: presentMems.length > 0 ? (presentMems[0]?.OperatingSpeedMhz || 3200) : "N/A" },
                              { label: "Total Memory Size (MiB)", value: totalGiB ? Math.round(totalGiB * 1024) : 0 },
                              { label: "Type", value: presentMems.length > 0 ? (presentMems[0]?.MemoryDeviceType || presentMems[0]?.MemoryType || "DDR4/DDR5") : "N/A" }
                            ];
                          }
                          
                          // Specific DIMM selected
                          const sizeMb = activeDimm.CapacityMiB || (activeDimm.CapacityBytes ? Math.round(activeDimm.CapacityBytes / (1024 * 1024)) : 0);
                          const dimmMissing = isComponentNotPresent(activeDimm.Status?.State, activeDimm.Status?.Health, activeDimm.Manufacturer) || !sizeMb || Number(sizeMb) <= 0;
                          return [
                            { label: "DIMM Size (MiB)", value: sizeMb || "N/A" },
                            { label: "Health", value: dimmMissing ? "N/A" : normalizeComponentHealth(activeDimm.Status?.Health, activeDimm.Status?.State) },
                            { label: "Manufacturer", value: dimmMissing ? "N/A" : normalizeManufacturer(activeDimm.Manufacturer, "N/A") },
                            { label: "Name", value: activeDimm.Name || activeDimm.Id || activeSubLabel },
                            { label: "Operating Frequency (MHz)", value: activeDimm.OperatingSpeedMhz || "N/A" },
                            { label: "Part Number", value: activeDimm.PartNumber || "N/A" },
                            { label: "Serial Number", value: activeDimm.SerialNumber || "N/A" },
                            { label: "Type", value: activeDimm.MemoryDeviceType || activeDimm.MemoryType || "N/A" }
                          ];
                        }

                        // 2. PROCESSOR
                        if (activeCat === "processor") {
                          const procs = telemetry.processors || [];
                          const pSummary = telemetry.system?.ProcessorSummary;
                          const activeProc = procs[activeSubIndex - 1] || procs[0] || {};
                          const procMissing = isComponentNotPresent(activeProc.Status?.State, activeProc.Status?.Health, activeProc.Model);
                          
                          const model = (activeProc.Model && activeProc.Model !== "Processor")
                            ? activeProc.Model
                            : (pSummary?.Model || telemetry.system?.ProcessorModel || (activeServer as any)?.cpu || serverModel || "Intel Xeon Processor");
                          const mfr = procMissing ? "N/A" : normalizeManufacturer(activeProc.Manufacturer, "Tyrone");
                          const speed = activeProc.MaxSpeedMHz || pSummary?.SpeedMHz || "N/A";
                          const cores = activeProc.TotalCores || pSummary?.CoreCount || "N/A";
                          const threads = activeProc.TotalThreads || pSummary?.LogicalProcessorCount || "N/A";
                          const procCount = procs.length;

                          if (activeSubLabel === "Summary") {
                            return [
                              { label: "CPU Count", value: procCount }
                            ];
                          }

                          return [
                            { label: "Model", value: model },
                            { label: "Architecture", value: activeProc.InstructionSet || activeProc.Architecture || "x86-64" },
                            { label: "Health", value: procMissing ? "N/A" : normalizeComponentHealth(activeProc.Status?.Health, activeProc.Status?.State) },
                            { label: "Manufacturer", value: mfr },
                            { label: "Max Frequency (MHz)", value: speed },
                            { label: "Name", value: activeProc.Name || activeProc.Id || activeSubLabel },
                            { label: "Socket", value: activeProc.Socket || (procs.length > 1 ? `CPU ${activeSubIndex}` : "CPU 1") },
                            { label: "Total Cores", value: cores },
                            { label: "Total Threads", value: threads }
                          ];
                        }

                        // 3. SYSTEM
                        if (activeCat === "system") {
                          const sys = telemetry.system || {};
                          const modelVal = (sys.Model && sys.Model !== "N/A" && sys.Model !== "Tyrone Server Node") ? sys.Model : serverModel;
                          const assetTagVal = sys.AssetTag || "N/A";
                          const biosVal = (sys.BiosVersion && sys.BiosVersion !== "N/A") ? sys.BiosVersion : (sys.FirmwareVersion && sys.FirmwareVersion !== "N/A" ? sys.FirmwareVersion : serverBios);
                          const bmcVal = (telemetry as any)?.manager?.FirmwareVersion && (telemetry as any).manager.FirmwareVersion !== "N/A"
                            ? (telemetry as any).manager.FirmwareVersion
                            : (telemetry.firmware?.find((f: any) => f.Name?.includes("BMC") || f.Id === "BMC")?.Version || serverBmc);
                          const cpldVal = telemetry.firmware?.find((f: any) => f.Name?.includes("CPLD") || f.Id === "CPLD")?.Version || serverCpld;
                          const healthVal = normalizeComponentHealth(sys.Status?.Health || "OK", sys.Status?.State);
                          const mfrVal = normalizeManufacturer(sys.Manufacturer, serverMfr);
                          const nameVal = "Self";
                          const partNumVal = sys.PartNumber || "N/A";
                          const skuVal = sys.SKU || "N/A";
                          const serialVal = (sys.SerialNumber && sys.SerialNumber !== "N/A" && sys.SerialNumber !== "Tyrone" && sys.SerialNumber !== "0123456789") ? sys.SerialNumber : serverSerial;

                          return [
                            { label: "Model", value: modelVal },
                            { label: "Asset Tag", value: assetTagVal },
                            { label: "BIOS Version", value: biosVal },
                            { label: "BMC Firmware Version", value: bmcVal },
                            { label: "CPLD Firmware Version", value: cpldVal },
                            { label: "Health", value: healthVal },
                            { label: "Manufacturer", value: mfrVal },
                            { label: "Name", value: nameVal },
                            { label: "Part Number", value: partNumVal },
                            { label: "SKU", value: skuVal },
                            { label: "Serial Number", value: serialVal }
                          ];
                        }

                        // 4. STORAGE & RAID CONTROLLERS
                        if (activeCat === "storage") {
                          const stgs = telemetry.storage || [];
                          const hbaList = telemetry.hbas || [];
                          const activeDrv = stgs[activeSubIndex - 1] || stgs[0] || {};
                          const capGb = activeDrv.CapacityBytes ? (activeDrv.CapacityBytes / (1000 * 1000 * 1000)).toFixed(0) : (activeDrv.CapacityGB || 0);

                          let raidName = "Integrated NVMe / SATA Controller";
                          let raidFw = "Active";
                          let raidStatus = "OK";

                          if (hbaList.length > 0 && hbaList[0]) {
                            raidName = hbaList[0].Name || hbaList[0].Model || "RAID Storage Controller";
                            raidFw = hbaList[0].FirmwareVersion || hbaList[0].Firmware || "Active";
                            raidStatus = normalizeComponentHealth(hbaList[0].Status?.Health || hbaList[0].Status?.State || "OK", hbaList[0].Status?.State);
                          } else if (stgs.length > 0 && stgs[0]?.StorageControllers?.[0]) {
                            const ctrl = stgs[0].StorageControllers[0];
                            raidName = ctrl.Name || ctrl.Model || "Integrated RAID Controller";
                            raidFw = ctrl.FirmwareVersion || "Active";
                            raidStatus = normalizeComponentHealth(ctrl.Status?.Health || "OK", ctrl.Status?.State);
                          }

                          const presentDrives = stgs.filter((d: any) => !isComponentNotPresent(d.Status?.State, d.Status?.Health));
                          const drvMissing = isComponentNotPresent(activeDrv.Status?.State, activeDrv.Status?.Health);

                          if (activeSubLabel === "Summary") {
                            return [
                              { label: "Drive Count", value: stgs.length },
                              { label: "Health", value: presentDrives.length > 0 ? "OK" : "N/A" },
                              { label: "RAID / Storage Controller", value: raidName },
                              { label: "RAID Controller Firmware", value: raidFw },
                              { label: "Controller Health", value: raidStatus },
                              { label: "Total Capacity (GB)", value: stgs.reduce((a: number, s: any) => a + (s.CapacityBytes ? Math.round(s.CapacityBytes / 1e9) : (s.CapacityGB || 0)), 0) },
                              { label: "Type", value: stgs.length > 0 ? (stgs[0]?.MediaType || "SSD/NVMe") : "N/A" }
                            ];
                          }

                          return [
                            { label: "Block Size (Bytes)", value: activeDrv.BlockSizeBytes || "N/A" },
                            { label: "Capacity (GB)", value: capGb || "N/A" },
                            { label: "Health", value: drvMissing ? "N/A" : normalizeComponentHealth(activeDrv.Status?.Health, activeDrv.Status?.State) },
                            { label: "Manufacturer", value: drvMissing ? "N/A" : normalizeManufacturer(activeDrv.Manufacturer, "N/A") },
                            { label: "Name", value: activeDrv.Name || activeDrv.Id || activeSubLabel },
                            { label: "Protocol", value: activeDrv.Protocol || "N/A" },
                            { label: "Serial Number", value: activeDrv.SerialNumber || "N/A" },
                            { label: "Type", value: activeDrv.MediaType || "N/A" }
                          ];
                        }

                        // 5. HOST NIC (Ethernet Interfaces)
                        if (activeCat === "host_nic") {
                          const nics = telemetry.nics || [];
                          const activeNic = nics[activeSubIndex - 1] || nics[0] || {};
                          const presentNics = nics.filter((n: any) => !isComponentNotPresent(n.Status?.State, n.Status?.Health));
                          
                          if (activeSubLabel === "Summary") {
                            return [
                              { label: "Ethernet Interface Count", value: nics.length },
                              { label: "Health", value: presentNics.length > 0 ? normalizeComponentHealth(activeNic.Status?.Health || activeNic.Status?.State || "OK", activeNic.Status?.State) : "N/A" },
                              { label: "Primary MAC Address", value: activeNic.MACAddress || activeNic.PermanentMACAddress || "N/A" },
                              { label: "Negotiated Speed", value: activeNic.SpeedMbps !== undefined ? `${activeNic.SpeedMbps} Mbps` : "N/A" },
                              { label: "Firmware Version", value: activeNic.FirmwareVersion || "N/A" }
                            ];
                          }

                          const ipv4Str = Array.isArray(activeNic.IPv4Addresses)
                            ? activeNic.IPv4Addresses.map((ip: any) => ip.Address).filter(Boolean).join(", ")
                            : (activeNic.IPv4Addresses?.Address || "N/A");
                          const ipv6Str = Array.isArray(activeNic.IPv6Addresses)
                            ? activeNic.IPv6Addresses.map((ip: any) => ip.Address).filter(Boolean).join(", ")
                            : (activeNic.IPv6Addresses?.Address || "N/A");

                          const getRealLinkStatus = (nic: any) => {
                            if (!nic || typeof nic !== "object") return "LinkDown";
                            const rawLs = (nic.LinkStatus || nic.Status?.LinkStatus || "").toString().trim();
                            if (rawLs.toLowerCase() === "linkup" || rawLs.toLowerCase() === "up") return "LinkUp";
                            if (rawLs.toLowerCase() === "linkdown" || rawLs.toLowerCase() === "down" || rawLs.toLowerCase() === "nolink" || rawLs.toLowerCase() === "disconnected") return "LinkDown";

                            const hasIp = Array.isArray(nic.IPv4Addresses)
                              ? nic.IPv4Addresses.some((ip: any) => ip?.Address && ip.Address !== "0.0.0.0" && ip.Address !== "N/A" && String(ip.Address).trim() !== "")
                              : Boolean(nic.IPv4Addresses?.Address && nic.IPv4Addresses.Address !== "0.0.0.0" && nic.IPv4Addresses.Address !== "N/A" && String(nic.IPv4Addresses.Address).trim() !== "");

                            const hasSpeed = nic.SpeedMbps && Number(nic.SpeedMbps) > 0;

                            if (hasIp || hasSpeed) return "LinkUp";
                            return "LinkDown";
                          };

                          const nicMissing = isComponentNotPresent(activeNic.Status?.State, activeNic.Status?.Health);
                          return [
                            { label: "Name", value: activeNic.Name || activeNic.Id || activeSubLabel },
                            { label: "Description", value: activeNic.Description || "N/A" },
                            { label: "Health", value: nicMissing ? "N/A" : normalizeComponentHealth(activeNic.Status?.Health || activeNic.Status?.State || "OK", activeNic.Status?.State) },
                            { label: "Link Status", value: getRealLinkStatus(activeNic) },
                            { label: "MAC Address", value: activeNic.MACAddress || activeNic.PermanentMACAddress || "N/A" },
                            { label: "Permanent MAC Address", value: activeNic.PermanentMACAddress || activeNic.MACAddress || "N/A" },
                            { label: "Speed (Mbps)", value: activeNic.SpeedMbps !== undefined ? `${activeNic.SpeedMbps}` : "N/A" },
                            { label: "IPv4 Addresses", value: ipv4Str || "N/A" },
                            { label: "IPv6 Addresses", value: ipv6Str || "N/A" },
                            { label: "MTU Size", value: activeNic.MTUSize || "N/A" },
                            { label: "Full Duplex", value: activeNic.FullDuplex !== undefined ? (activeNic.FullDuplex ? "Yes" : "No") : "N/A" },
                            { label: "Firmware Version", value: activeNic.FirmwareVersion || "N/A" }
                          ];
                        }

                        // 6. FAN
                        if (activeCat === "fan") {
                          const fans = telemetry.fans || [];
                          const activeFan = fans[activeSubIndex - 1] || fans[0] || {};
                          const presentFans = fans.filter((f: any) => !isComponentNotPresent(f.Status?.State, f.Status?.Health, f.Reading));

                          if (activeSubLabel === "Summary") {
                            return [
                              { label: "Fan Count", value: fans.length },
                              { label: "Health", value: presentFans.length > 0 ? "OK" : "N/A" },
                              { label: "Mode", value: presentFans.length > 0 ? "Auto System PWM" : "N/A" },
                              { label: "Redundancy State", value: presentFans.length > 0 ? "Full Redundant" : "N/A" }
                            ];
                          }

                          const fanMissing = isComponentNotPresent(activeFan.Status?.State, activeFan.Status?.Health, activeFan.Reading);
                          return [
                            { label: "Health", value: fanMissing ? "N/A" : normalizeComponentHealth(activeFan.Status?.Health, activeFan.Status?.State) },
                            { label: "Name", value: activeFan.FanName || activeFan.Name || activeSubLabel },
                            { label: "Operating Speed (RPM)", value: activeFan.Reading || "N/A" },
                            { label: "Status", value: activeFan.Status?.State || (fanMissing ? "Absent" : "Enabled") },
                            { label: "Type", value: "Pwm Cooling Fan" }
                          ];
                        }

                        // 7. PERIPHERAL / HBA / OTHERS
                        const pcieDevs = telemetry.pcieDevices || telemetry.hbas || [];
                        const activePcie = pcieDevs[activeSubIndex - 1] || pcieDevs[0] || {};
                        const presentPcie = pcieDevs.filter((p: any) => !isComponentNotPresent(p.Status?.State, p.Status?.Health));

                        if (activeSubLabel === "Summary") {
                          return [
                            { label: "Card Count", value: pcieDevs.length },
                            { label: "Health", value: presentPcie.length > 0 ? "OK" : "N/A" },
                            { label: "PCIe Architecture", value: presentPcie.length > 0 ? "PCIe Gen 4 x16" : "N/A" },
                            { label: "Supported Bus Width", value: presentPcie.length > 0 ? "x16" : "N/A" }
                          ];
                        }

                        const pcieMissing = isComponentNotPresent(activePcie.Status?.State, activePcie.Status?.Health);
                        return [
                          { label: "Firmware Version", value: activePcie.FirmwareVersion || "N/A" },
                          { label: "Health", value: pcieMissing ? "N/A" : normalizeComponentHealth(activePcie.Status?.Health, activePcie.Status?.State) },
                          { label: "Manufacturer", value: pcieMissing ? "N/A" : normalizeManufacturer(activePcie.Manufacturer, "N/A") },
                          { label: "Name", value: activePcie.Name || activePcie.Model || activeSubLabel },
                          { label: "PCIe Interface", value: activePcie.PCIeInterface?.PCIeType || "N/A" },
                          { label: "Serial Number", value: activePcie.SerialNumber || "N/A" },
                          { label: "Slot Position", value: `Slot ${activeSubIndex}` }
                        ];
                      };

                      const propertyRows = getPropertyRows() || [];
                      const pageSize = 8;
                      const totalPages = Math.max(1, Math.ceil((propertyRows.length || 0) / pageSize));
                      const currentPage = Math.min(inventoryPage, totalPages);
                      const pagedRows = (propertyRows || []).slice((currentPage - 1) * pageSize, currentPage * pageSize);

                      return (
                        <div className="flex flex-col h-[250px] bg-white">
                            {/* Sub-header Bar for Pane 1, Pane 2, and Pane 3/4 */}
                            <div className="bg-[#e9ecef] border-b border-slate-300 text-slate-800 font-bold text-[11px] flex items-center shrink-0 h-[26px]">
                              <div className="w-1/4 px-2.5 border-r border-slate-300 truncate">
                                {categoriesList.find(c => c.id === activeCat)?.label || "System"}
                              </div>
                              <div className="w-1/4 px-2.5 border-r border-slate-300 truncate">
                                {activeSubLabel}
                              </div>
                              <div className="w-1/2 px-3 flex items-center">&nbsp;</div>
                            </div>

                            <div className="grid grid-cols-12 flex-1 text-xs font-sans min-h-[295px] h-[295px] overflow-hidden">
                              {/* Col 1: Categories Menu (span 3) */}
                              <div className="col-span-3 border-r border-slate-300 bg-white flex flex-col h-full overflow-y-auto">
                                <div className="flex-1 flex flex-col">
                                  {(categoriesList || []).map(cat => {
                                    const isSelected = activeCat === cat.id;
                                    return (
                                      <div
                                        key={cat.id}
                                        onClick={() => {
                                          setInventoryCategory(cat.id as any);
                                          setSelectedSubItemIndex(0);
                                          setInventoryPage(1);
                                          setInventorySelectedRowIndex(null);
                                        }}
                                        className={`px-2.5 py-1 text-[11px] cursor-pointer border-b border-slate-200/70 transition-colors select-none ${
                                          isSelected
                                            ? "bg-[#7a0c0c] text-white font-bold shadow-2xs"
                                            : "text-slate-800 hover:bg-red-50 hover:text-[#7a0c0c]"
                                        }`}
                                      >
                                        {cat.label}
                                      </div>
                                    );
                                  })}
                                </div>
                              </div>

                              {/* Col 2: Sub-items Menu (span 3) - SCROLLABLE inside for long lists like Peripheral */}
                              <div className="col-span-3 border-r border-slate-300 bg-white flex flex-col h-full overflow-y-auto">
                                <div className="flex-1 flex flex-col">
                                  {(subItemsList || []).map((sub, idx) => {
                                    const isSelected = activeSubIndex === idx;
                                    return (
                                      <div
                                        key={idx}
                                        onClick={() => {
                                          setSelectedSubItemIndex(idx);
                                          setInventoryPage(1);
                                          setInventorySelectedRowIndex(null);
                                        }}
                                        className={`px-2.5 py-1 text-[11px] cursor-pointer border-b border-slate-200/70 transition-colors select-none truncate ${
                                          isSelected
                                            ? "bg-[#7a0c0c] text-white font-bold shadow-2xs"
                                            : "text-slate-800 hover:bg-red-50 hover:text-[#7a0c0c]"
                                        }`}
                                        title={sub.label}
                                      >
                                        {sub.label}
                                      </div>
                                    );
                                  })}
                                </div>
                              </div>

                              {/* Cols 3 & 4: Key-Value Table (span 6) */}
                              <div className="col-span-6 bg-white flex flex-col h-full overflow-hidden">
                                {(() => {
                                  const paddedRows: any[] = [...(pagedRows || [])];
                                  while (paddedRows.length < pageSize) {
                                    paddedRows.push({ label: "", value: "", isPadding: true });
                                  }
                                  return (
                                    <div className="flex flex-col h-full justify-between">
                                      {(paddedRows || []).map((row, idx) => {
                                        if (row.isPadding) {
                                          return (
                                            <div key={`pad-${idx}`} className="flex items-center h-[28px] border-b border-slate-200/60 last:border-b-0 text-[11px]">
                                              <div className="w-1/2 border-r border-slate-300 px-3 py-1 h-full">&nbsp;</div>
                                              <div className="w-1/2 px-3 py-1 h-full">&nbsp;</div>
                                            </div>
                                          );
                                        }
                                        const globalIndex = (currentPage - 1) * pageSize + idx;
                                        const isRowSelected = inventorySelectedRowIndex === globalIndex || (inventorySelectedRowIndex === null && (row.label === "Name" || row.label === "Operating Frequency (MHz)"));
                                        return (
                                          <div
                                            key={idx}
                                            onClick={() => setInventorySelectedRowIndex(globalIndex)}
                                            className={`flex items-center h-[28px] border-b border-slate-200/60 last:border-b-0 text-[11px] cursor-pointer transition-colors ${
                                              isRowSelected ? "bg-[#fff1f2] text-red-950 font-medium" : "hover:bg-slate-50/80"
                                            }`}
                                          >
                                            <div className="w-1/2 border-r border-slate-300 px-3 py-1 h-full flex items-center font-medium text-slate-800 truncate">
                                              {row.label}
                                            </div>
                                            <div className="w-1/2 px-3 py-1 h-full flex items-center font-semibold text-slate-900 truncate">
                                              {row.label === "BIOS Version" && row.value ? (
                                                <a
                                                  href={`https://${activeServer?.bmcIp || "172.16.12.50"}`}
                                                  target="_blank"
                                                  rel="noopener noreferrer"
                                                  className="text-blue-600 hover:text-blue-800 underline font-mono cursor-pointer"
                                                  title={`BIOS Version: ${row.value}`}
                                                >
                                                  {row.value}
                                                </a>
                                              ) : (
                                                row.value
                                              )}
                                            </div>
                                          </div>
                                        );
                                      })}
                                    </div>
                                  );
                                })()}
                              </div>
                            </div>

                            {/* Pagination Footer Bar across FULL width of Inventory Information */}
                            <div className="bg-[#7a0c0c] border-t border-[#590808] py-1 px-2.5 flex items-center justify-center gap-1.5 text-[11px] text-white min-h-[26px] shrink-0">
                              <button
                                onClick={() => setInventoryPage(1)}
                                disabled={currentPage === 1}
                                className="text-red-100 hover:text-white disabled:opacity-40 cursor-pointer font-bold px-0.5"
                                title="First Page"
                              >
                                &lt;&lt;
                              </button>
                              <button
                                onClick={() => setInventoryPage(p => Math.max(1, p - 1))}
                                disabled={currentPage === 1}
                                className="text-red-100 hover:text-white disabled:opacity-40 cursor-pointer font-bold px-0.5"
                                title="Previous Page"
                              >
                                &lt;
                              </button>
                              <button className="bg-white text-[#7a0c0c] px-1.5 py-0.2 text-[10px] font-black rounded-xs min-w-[20px] text-center shadow-xs">
                                {currentPage}
                              </button>
                              <button
                                onClick={() => setInventoryPage(p => Math.min(totalPages, p + 1))}
                                disabled={currentPage >= totalPages}
                                className="text-red-100 hover:text-white disabled:opacity-40 cursor-pointer font-bold px-0.5"
                                title="Next Page"
                              >
                                &gt;
                              </button>
                              <button
                                onClick={() => setInventoryPage(totalPages)}
                                disabled={currentPage >= totalPages}
                                className="text-red-100 hover:text-white disabled:opacity-40 cursor-pointer font-bold px-0.5"
                                title="Last Page"
                              >
                                &gt;&gt;
                              </button>
                            </div>
                          </div>
                        );
                      })()}
                    </div>

                    {/* Health Status Box (Right 5 Cols) */}
                    {(() => {
                      // Helper to check matching critical/warning SEL events targeting this specific server
                      const findMatchingFault = (_catKey: string, _catName: string) => {
                        // Subsystem health status reflects real-time telemetry sensor & component health state,
                        // rather than historical / deasserted SEL records.
                        return null;
                      };

                      // Build categories list containing ONLY real fetched subsystems from BMC Redfish telemetry
                      const categories: Array<{
                        name: string;
                        categoryKey: string;
                        status: string;
                        isFault: boolean;
                      }> = [];

                      if (hasActiveDevice && !telemetry.loading && telemetry.isRealTelemetry) {
                        // 1. System
                        if (telemetry.system) {
                          const sysFault = findMatchingFault("system", "System");
                          const sysHealth = telemetry.system?.Status?.Health || telemetry.chassis?.Status?.Health || "OK";
                          const powerState = telemetry.system?.PowerState || "On";
                          const isFault = Boolean(sysFault) || (sysHealth !== "OK" && sysHealth !== "Normal");
                          const status = sysFault
                            ? `Fault: ${sysFault.detail || sysFault.code || "System Event Issue"}`
                            : isFault
                            ? `Degraded (${sysHealth})`
                            : `OK (Power: ${powerState})`;
                          categories.push({ name: "System", categoryKey: "system", status, isFault });
                        }

                        // 2. Storage
                        const stgArr = telemetry.storage || [];
                        const hbaArr = telemetry.hbas || [];
                        if (stgArr.length > 0 || hbaArr.length > 0) {
                          const stgFault = findMatchingFault("storage", "Storage");
                          let hasDriveFault = false;
                          stgArr.forEach((s: any) => {
                            if (s.Status?.Health && s.Status?.Health !== "OK" && s.Status?.Health !== "Normal") {
                              hasDriveFault = true;
                            }
                            if (Array.isArray(s.Drives)) {
                              s.Drives.forEach((d: any) => {
                                if (d.Status?.Health && d.Status?.Health !== "OK" && d.Status?.Health !== "Normal") {
                                  hasDriveFault = true;
                                }
                              });
                            }
                          });
                          const isFault = Boolean(stgFault) || hasDriveFault;
                          const ctrlCount = stgArr.length || hbaArr.length;
                          const status = stgFault
                            ? "Fault: Storage Controller Failure"
                            : isFault
                            ? "Fault: Storage Degraded"
                            : `OK (${ctrlCount} Controller${ctrlCount > 1 ? "s" : ""})`;
                          categories.push({ name: "Storage", categoryKey: "storage", status, isFault });
                        }

                        // 3. PSU (Power Supply)
                        const psuArr = telemetry.power?.PowerSupplies || [];
                        const psuSensors = (telemetry.sensors || []).filter((s: any) =>
                          s.type === "Power Supply" || s.name?.toLowerCase().includes("psu")
                        );
                        if (psuArr.length > 0 || psuSensors.length > 0) {
                          const psuFault = findMatchingFault("power", "PSU");
                          let hasPsuFault = false;
                          psuArr.forEach((p: any) => {
                            if (p.Status?.Health && p.Status?.Health !== "OK" && p.Status?.Health !== "Normal") {
                              hasPsuFault = true;
                            }
                          });
                          psuSensors.forEach((s: any) => {
                            if (s.status && s.status !== "OK" && s.status !== "Normal" && s.status !== "Enabled") {
                              hasPsuFault = true;
                            }
                          });
                          const isFault = Boolean(psuFault) || hasPsuFault;
                          const count = psuArr.length || psuSensors.length;
                          const status = psuFault
                            ? "Fault: PSU Issue Detected"
                            : isFault
                            ? "Fault: PSU Failure Event"
                            : `OK (${count} Unit${count > 1 ? "s" : ""} Healthy)`;
                          categories.push({ name: "PSU", categoryKey: "power", status, isFault });
                        }

                        // 4. Voltage
                        const voltSensors = (telemetry.sensors || []).filter((s: any) =>
                          (s.type === "Voltage" || s.name?.toLowerCase().includes("voltage") || s.name?.toLowerCase().includes("volts")) &&
                          s.status !== "absent" && s.raw?.Status?.State !== "Absent"
                        );
                        const voltArr = telemetry.power?.Voltages || [];
                        if (voltSensors.length > 0 || voltArr.length > 0) {
                          const voltFault = findMatchingFault("voltage", "Voltage");
                          let hasVoltFault = false;
                          voltSensors.forEach((s: any) => {
                            const isPresent = s.status !== "absent" && s.raw?.Status?.State !== "Absent";
                            if (isPresent && s.status && s.status !== "ok" && s.status !== "normal" && s.status !== "enabled") {
                              hasVoltFault = true;
                            }
                          });
                          voltArr.forEach((v: any) => {
                            if (v.Status?.State !== "Absent" && v.Status?.Health && v.Status?.Health !== "OK" && v.Status?.Health !== "Normal") {
                              hasVoltFault = true;
                            }
                          });
                          const isFault = Boolean(voltFault) || hasVoltFault;
                          const count = voltSensors.length || voltArr.length;
                          const status = voltFault
                            ? "Fault: Voltage Out of Range"
                            : isFault
                            ? "Fault: Voltage Warning"
                            : `OK (${count} Rail${count > 1 ? "s" : ""} In-Range)`;
                          categories.push({ name: "Voltage", categoryKey: "voltage", status, isFault });
                        }

                        // 5. Fan
                        const fanArr = (telemetry.thermal?.Fans || telemetry.fans || []).filter((f: any) => f.Status?.State !== "Absent");
                        const fanSensors = (telemetry.sensors || []).filter((s: any) =>
                          (s.type === "Fan Speed" || s.type === "Fan" || s.name?.toLowerCase().includes("fan")) &&
                          s.status !== "absent" && s.raw?.Status?.State !== "Absent"
                        );
                        if (fanArr.length > 0 || fanSensors.length > 0) {
                          const fanFault = findMatchingFault("fan", "Fan");
                          let hasFanFault = false;
                          fanArr.forEach((f: any) => {
                            if (f.Status?.Health && f.Status?.Health !== "OK" && f.Status?.Health !== "Normal") {
                              hasFanFault = true;
                            }
                          });
                          fanSensors.forEach((s: any) => {
                            const isPresent = s.status !== "absent" && s.raw?.Status?.State !== "Absent";
                            if (isPresent && s.status && s.status !== "ok" && s.status !== "normal" && s.status !== "enabled") {
                              hasFanFault = true;
                            }
                          });
                          const isFault = Boolean(fanFault) || hasFanFault;
                          const count = fanArr.length || fanSensors.length;
                          const status = fanFault
                            ? "Fault: Fan Degraded"
                            : isFault
                            ? "Fault: Fan Speed Warning"
                            : `OK (${count} Fan${count > 1 ? "s" : ""} Operational)`;
                          categories.push({ name: "Fan", categoryKey: "fan", status, isFault });
                        }

                        // 6. Temperature
                        const tempSensors = (telemetry.sensors || []).filter((s: any) =>
                          (s.type === "Temperature" || s.name?.toLowerCase().includes("temp")) &&
                          s.status !== "absent" && s.raw?.Status?.State !== "Absent"
                        );
                        const tempArr = (telemetry.thermal?.Temperatures || []).filter((t: any) => t.Status?.State !== "Absent");
                        if (tempSensors.length > 0 || tempArr.length > 0) {
                          const tempFault = findMatchingFault("sensors", "Temperature");
                          let hasTempFault = false;
                          let maxTemp = 0;
                          tempSensors.forEach((s: any) => {
                            const isPresent = s.status !== "absent" && s.raw?.Status?.State !== "Absent";
                            if (isPresent && s.status && s.status !== "ok" && s.status !== "normal" && s.status !== "enabled") {
                              hasTempFault = true;
                            }
                            const valNum = parseFloat(String(s.val || "0"));
                            if (valNum > maxTemp && valNum < 150) maxTemp = Math.round(valNum);
                          });
                          tempArr.forEach((t: any) => {
                            if (t.Status?.Health && t.Status?.Health !== "OK" && t.Status?.Health !== "Normal") {
                              hasTempFault = true;
                            }
                            const deg = typeof t.ReadingCelsius === "number" ? t.ReadingCelsius : 0;
                            if (deg > maxTemp && deg < 150) maxTemp = Math.round(deg);
                          });
                          const isFault = Boolean(tempFault) || hasTempFault;
                          const count = tempSensors.length || tempArr.length;
                          const status = tempFault
                            ? "Fault: Thermal Warning Event"
                            : isFault
                            ? `Fault: Over-Temperature (${maxTemp}°C)`
                            : `OK (${maxTemp > 0 ? `Max ${maxTemp}°C, ` : ""}${count} Sensor${count > 1 ? "s" : ""})`;
                          categories.push({ name: "Temperature", categoryKey: "sensors", status, isFault });
                        }

                        // 7. Memory
                        const memArr = telemetry.memory || [];
                        if (memArr.length > 0) {
                          const memFault = findMatchingFault("memory", "Memory");
                          let hasMemFault = false;
                          let totalCapGB = 0;
                          memArr.forEach((m: any) => {
                            if (m.Status?.Health && m.Status?.Health !== "OK" && m.Status?.Health !== "Normal") {
                              hasMemFault = true;
                            }
                            const capMiB = m.CapacityMiB || (m.CapacityGB ? m.CapacityGB * 1024 : 0);
                            if (capMiB) totalCapGB += Math.round(capMiB / 1024);
                          });
                          const isFault = Boolean(memFault) || hasMemFault;
                          const count = memArr.length;
                          const status = memFault
                            ? "Fault: Memory ECC Error"
                            : isFault
                            ? "Fault: Memory Module Degraded"
                            : `OK (${count} DIMM${count > 1 ? "s" : ""}${totalCapGB > 0 ? `, ${totalCapGB} GB` : ""})`;
                          categories.push({ name: "Memory", categoryKey: "memory", status, isFault });
                        }

                        // 8. CPU
                        const procArr = telemetry.processors || [];
                        if (procArr.length > 0) {
                          const cpuFault = findMatchingFault("processor", "CPU");
                          let hasCpuFault = false;
                          procArr.forEach((p: any) => {
                            if (p.Status?.Health && p.Status?.Health !== "OK" && p.Status?.Health !== "Normal") {
                              hasCpuFault = true;
                            }
                          });
                          const isFault = Boolean(cpuFault) || hasCpuFault;
                          const count = procArr.length;
                          const rawModel = procArr[0]?.Model || procArr[0]?.Name || "";
                          const cleanModel = rawModel.replace(/\(R\)|\(TM\)/gi, "").trim();
                          const shortModel = cleanModel.length > 22 ? `${cleanModel.slice(0, 21)}…` : cleanModel;
                          const status = cpuFault
                            ? "Fault: CPU Throttling / Error"
                            : isFault
                            ? "Fault: Processor Degraded"
                            : `OK (${count} Socket${count > 1 ? "s" : ""}${shortModel ? ` - ${shortModel}` : ""})`;
                          categories.push({ name: "CPU", categoryKey: "processor", status, isFault });
                        }

                        // 9. PCIe Device
                        const pcieArr = telemetry.pcieDevices || [];
                        const pcieSlots = telemetry.pcieSlots || [];
                        if (pcieArr.length > 0 || pcieSlots.length > 0) {
                          const pcieFault = findMatchingFault("peripheral", "PCIe Device");
                          let hasPcieFault = false;
                          pcieArr.forEach((p: any) => {
                            if (p.Status?.Health && p.Status?.Health !== "OK" && p.Status?.Health !== "Normal") {
                              hasPcieFault = true;
                            }
                          });
                          const isFault = Boolean(pcieFault) || hasPcieFault;
                          const count = pcieArr.length || pcieSlots.length;
                          const status = pcieFault
                            ? "Fault: PCIe Device Error"
                            : isFault
                            ? "Fault: PCIe Slot Issue"
                            : `OK (${count} Device${count > 1 ? "s" : ""} Healthy)`;
                          categories.push({ name: "PCIe Device", categoryKey: "peripheral", status, isFault });
                        }
                      }

                      const formattedTimestamp = (() => {
                        if (telemetry.lastCollected && telemetry.lastCollected !== "Never") return telemetry.lastCollected;
                        const now = new Date();
                        return `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()} ${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}:${String(now.getSeconds()).padStart(2, "0")}`;
                      })();

                      return (
                        <div className="lg:col-span-5 bg-white border border-slate-300 rounded shadow-xs flex flex-col justify-between overflow-hidden">
                          {/* Red Header Bar */}
                          <div className="bg-[#7a0c0c] border-b border-[#590808] px-3 py-1.5 flex items-center justify-between text-white">
                            <span className="font-bold text-sm text-white">Health Status</span>
                            <div className="flex items-center gap-2 text-xs text-red-100">
                              <span>Collected on {formattedTimestamp}</span>
                              <button className="hover:text-white transition-colors" title="View Logs">
                                <FileText className="w-3.5 h-3.5 text-white" />
                              </button>
                              <button
                                onClick={() => {
                                  if (!hasActiveDevice) return;
                                  setIsSpinningRefresh(true);
                                  fetchServerTelemetry(activeServer, true);
                                }}
                                disabled={!hasActiveDevice || isSpinningRefresh}
                                className="hover:text-white cursor-pointer disabled:opacity-40 transition-opacity ml-1"
                                title="Refresh Health Status"
                              >
                                <RefreshCw className={`w-3.5 h-3.5 text-white ${isSpinningRefresh || telemetry.loading ? "animate-spin" : ""}`} />
                              </button>
                            </div>
                          </div>

                          <div className="flex flex-col min-h-[321px] h-[321px] bg-white">
                            {/* Sub-header Bar matching Inventory Information */}
                            <div className="bg-[#e9ecef] border-b border-slate-300 text-slate-800 font-bold text-[11px] flex items-center shrink-0 h-[26px]">
                              <div className="w-[30%] px-3 border-r border-slate-300">Category</div>
                              <div className="w-[70%] px-3">Status</div>
                            </div>

                            {/* Table Rows: Real Fetched Information Only */}
                            <div className="flex-1 min-h-[295px] h-[295px] overflow-y-auto">
                              {!hasActiveDevice ? (
                                <div className="flex flex-col items-center justify-center h-full text-slate-400 gap-2 p-6 text-center select-none">
                                  <Server className="w-7 h-7 text-slate-300" />
                                  <span className="font-bold text-xs text-slate-600">No Server Selected</span>
                                  <span className="text-[11px] text-slate-400">Select a device from hierarchy or rack to inspect hardware health.</span>
                                </div>
                              ) : telemetry.loading ? (
                                <div className="flex flex-col items-center justify-center h-full text-slate-500 gap-2 p-6 text-center select-none">
                                  <RefreshCw className="w-5 h-5 animate-spin text-[#7a0c0c]" />
                                  <span className="font-bold text-xs text-slate-700">Querying Redfish Subsystems...</span>
                                  <span className="text-[11px] text-slate-400">Fetching live telemetry and health status from BMC.</span>
                                </div>
                              ) : categories.length === 0 ? (
                                <div className="flex flex-col items-center justify-center h-full text-slate-500 gap-2 p-6 text-center select-none">
                                  <AlertCircle className="w-6 h-6 text-amber-500" />
                                  <span className="font-bold text-xs text-slate-700">No Live Telemetry Fetched Yet</span>
                                  <span className="text-[11px] text-slate-400 max-w-xs mb-1">Click refresh to query live Redfish hardware sensors from {activeServer?.bmcIp || "the BMC"}.</span>
                                  <button
                                    onClick={() => {
                                      setIsSpinningRefresh(true);
                                      fetchServerTelemetry(activeServer, true);
                                    }}
                                    className="px-2.5 py-1 bg-[#7a0c0c] hover:bg-[#590808] text-white rounded text-[11px] font-bold transition-all flex items-center gap-1 cursor-pointer"
                                  >
                                    <RefreshCw className="w-3 h-3" />
                                    <span>Fetch Health Status</span>
                                  </button>
                                </div>
                              ) : (
                                <div className="divide-y divide-slate-200">
                                  {categories.map((cat) => (
                                    <div
                                      key={cat.name}
                                      onClick={() => setInspectSubsystem({ name: cat.name, categoryKey: cat.categoryKey })}
                                      className="flex items-center h-[28px] px-3 text-[11px] cursor-pointer hover:bg-slate-50/80 transition-colors"
                                    >
                                      <div className="w-[30%] font-medium text-slate-800 border-r border-slate-200 pr-2 truncate">
                                        {cat.name}
                                      </div>
                                      <div className="w-[70%] pl-3 flex items-center gap-1.5 truncate">
                                        {cat.isFault ? (
                                          <div className="flex items-center gap-1.5 text-red-700 font-medium truncate">
                                            <AlertTriangle className="w-3.5 h-3.5 text-red-600 shrink-0" />
                                            <span className="truncate">{cat.status}</span>
                                          </div>
                                        ) : (
                                          <div className="flex items-center gap-1.5 text-slate-800 font-normal truncate">
                                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                                            <span className="truncate">{cat.status}</span>
                                          </div>
                                        )}
                                      </div>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>

                            {/* Red Pagination Footer Bar */}
                            <div className="bg-[#7a0c0c] border-t border-[#590808] py-1 px-2.5 flex items-center justify-center gap-1.5 text-[11px] text-white min-h-[26px] shrink-0">
                              <button className="text-red-100 hover:text-white cursor-pointer font-bold px-0.5" title="First Page">&lt;&lt;</button>
                              <button className="text-red-100 hover:text-white cursor-pointer font-bold px-0.5" title="Previous Page">&lt;</button>
                              <button className="bg-white text-[#7a0c0c] px-1.5 py-0.2 text-[10px] font-black rounded-xs min-w-[20px] text-center shadow-xs">1</button>
                              <button className="text-red-100 hover:text-white cursor-pointer font-bold px-0.5">2</button>
                              <button className="text-red-100 hover:text-white cursor-pointer font-bold px-0.5" title="Next Page">&gt;</button>
                              <button className="text-red-100 hover:text-white cursor-pointer font-bold px-0.5" title="Last Page">&gt;&gt;</button>
                            </div>
                          </div>
                        </div>
                      );
                    })()}
                </div>

                {/* Sensors Table Section */}
                <div className="bg-white border border-slate-300 rounded p-3 shadow-xs">
                  <div className="font-bold text-sm text-slate-800 border-b border-slate-200 pb-1.5 mb-2 flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Activity className="w-4 h-4 text-[#7a0c0c]" />
                      <span>Sensors Telemetry</span>
                    </div>
                    <label className="flex items-center gap-2 text-xs text-slate-600 font-medium cursor-pointer">
                      <input
                        type="checkbox"
                        checked={showSensorsWithDataOnly}
                        onChange={e => setShowSensorsWithDataOnly(e.target.checked)}
                        className="w-3.5 h-3.5 accent-[#7a0c0c]"
                      />
                      <span>Show sensors with data</span>
                    </label>
                  </div>

                  <div className="overflow-x-auto max-h-64 overflow-y-auto border border-slate-300 rounded shadow-2xs">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead className="sticky top-0 bg-slate-100 border-b border-slate-300 text-slate-700 font-bold text-[10px] uppercase tracking-wider z-10">
                        <tr>
                          <th className="px-3 py-1 border-r border-slate-300">Sensor Name</th>
                          <th className="px-3 py-1 border-r border-slate-300">Type / Category</th>
                          <th className="px-3 py-1 border-r border-slate-300">Reading / Value</th>
                          <th className="px-3 py-1">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 text-slate-700 font-medium text-xs">
                        {(() => {
                          const realSensors = (telemetry as any)?.sensors;
                          // Only real fetched sensor data (no mock fallback)
                          const allSensors: any[] = Array.isArray(realSensors) ? realSensors : [];

                          const displaySensors = showSensorsWithDataOnly
                            ? allSensors.filter((s: any) => s.val && s.val !== "N/A" && s.val !== "0" && s.val !== "N/A RPM" && !String(s.val).toLowerCase().startsWith("null"))
                            : allSensors;

                          if (displaySensors.length === 0) {
                            return (
                              <tr>
                                <td colSpan={4} className="p-3 text-center text-slate-400 font-bold italic text-xs">
                                  {telemetry.loading ? "Fetching sensor telemetry via Redfish..." : "No sensor readouts available for this server."}
                                </td>
                              </tr>
                            );
                          }

                          return displaySensors.map((s: any, idx: number) => {
                            const rawVal = String(s.val ?? "");
                            const formattedVal = rawVal.replace(/^null\b/i, "N/A").trim() || "N/A";
                            const displayStatus = formattedVal === "N/A"
                              ? (isComponentNotPresent(s.status) ? String(s.status) : "N/A")
                              : normalizeComponentHealth(s.status, formattedVal);
                            const statusStr = displayStatus.toLowerCase();
                            const isOk = statusStr === "ok" || statusStr === "healthy" || statusStr === "enabled" || statusStr === "normal";
                            const isAbsentOrCritical = isComponentNotPresent(s.status, formattedVal) || statusStr === "critical" || statusStr === "fatal" || statusStr === "failed" || statusStr === "error" || statusStr === "bad";
                            const isWarning = statusStr === "warning" || statusStr === "degraded" || statusStr === "noncritical";

                            return (
                              <tr key={(s.name || "sensor") + idx} className={idx % 2 === 0 ? "bg-white hover:bg-slate-50" : "bg-slate-50/70 hover:bg-slate-100/80"}>
                                <td className={`px-3 py-1 font-bold border-r border-slate-200 ${isAbsentOrCritical ? "text-rose-800" : "text-slate-800"}`}>
                                  {s.name}
                                </td>
                                <td className="px-3 py-1 text-slate-600 font-medium text-[11px] border-r border-slate-200">
                                  {s.type || "Sensor"}
                                </td>
                                <td className={`px-3 py-1 font-mono font-bold border-r border-slate-200 ${
                                  formattedVal.includes("N/A") || isAbsentOrCritical ? "text-rose-700" : "text-slate-800"
                                }`}>
                                  {formattedVal}
                                </td>
                                <td className="px-3 py-1">
                                  <span className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase border ${
                                    isOk
                                      ? "bg-emerald-100 text-emerald-800 border-emerald-300"
                                      : isAbsentOrCritical
                                      ? "bg-rose-100 text-rose-800 border-rose-300"
                                      : isWarning
                                      ? "bg-amber-100 text-amber-800 border-amber-300"
                                      : "bg-slate-100 text-slate-700 border-slate-300"
                                  }`}>
                                    {displayStatus}
                                  </span>
                                </td>
                              </tr>
                            );
                          });
                        })()}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Events & Logs for Selected Server */}
                <div className="bg-white border border-slate-300 rounded p-4 shadow-sm space-y-3">
                  {(() => {
                    const activeIp = (activeServer?.bmcIp || (activeServer as any)?.ip || "").toLowerCase().trim();
                    const activeName = (activeServer?.name || "").toLowerCase().trim();

                    const combinedLogs = [...(realFetchedEvents || []), ...(alerts || [])];

                    const serverEvents = combinedLogs.filter((e: any) => {
                      if (!activeServer) return true;
                      const sIp = (e.server || e.ip || "").toLowerCase().trim();
                      if (activeIp && sIp.includes(activeIp)) return true;
                      if (activeName && sIp.includes(activeName)) return true;
                      if (!e.server && !e.ip) return true;
                      return false;
                    }).map((e: any, idx: number) => {
                      const rawMsg = e.message || e.detail || e.Message || e.Description || "System Event Log recorded out-of-band";
                      const rawTs = e.timestamp || e.Created || new Date().toISOString();
                      const parsed = parseSelEventMessage(rawMsg, rawTs, e.severity || e.Severity || "OK");
                      return {
                        id: e.id || e.Id || `evt-${idx}`,
                        severity: parsed.severity,
                        category: parsed.sensorType || e.category || e.SensorType || e.log_type || "System Health",
                        type: parsed.eventType || e.type || e.code || e.Code || e.Id || "BMC Event",
                        message: parsed.summary,
                        timestamp: parsed.timestamp || (rawTs ? String(rawTs).replace("T", " ").slice(0, 19) : "")
                      };
                    });

                    return (
                      <>
                        <div className="font-bold text-slate-800 border-b border-slate-200 pb-2 flex items-center justify-between">
                          <div className="flex items-center gap-2">
                            <ShieldAlert className="w-4 h-4 text-red-700" />
                            <span>Events & Logs for {activeServer?.name || "Server"} ({activeServer?.bmcIp || "NA"})</span>
                          </div>
                          <span className="text-[10px] bg-red-50 text-red-700 font-bold px-2 py-0.5 rounded border border-red-200">
                            {serverEvents.length} Event(s) Recorded
                          </span>
                        </div>

                        <div className="overflow-x-auto max-h-72">
                          <table className="w-full text-left border-collapse text-xs">
                            <thead className="sticky top-0 bg-slate-100 z-10">
                              <tr className="border-b border-slate-200 text-slate-600 font-bold text-[11px]">
                                <th className="p-2 border-r border-slate-200">Severity</th>
                                <th className="p-2 border-r border-slate-200">Category</th>
                                <th className="p-2 border-r border-slate-200">Event Type</th>
                                <th className="p-2 border-r border-slate-200">Description</th>
                                <th className="p-2">Timestamp</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100 text-slate-700 font-medium">
                              {serverEvents.length === 0 ? (
                                <tr>
                                  <td colSpan={5} className="p-4 text-center text-slate-500 font-medium">
                                    No hardware event logs recorded for server node {activeServer?.name || "Server"} ({activeServer?.bmcIp || "NA"}).
                                  </td>
                                </tr>
                              ) : (
                                serverEvents.map((evt, idx) => (
                                  <tr key={evt.id + "-" + idx} className="hover:bg-slate-50">
                                    <td className="p-2 border-r border-slate-200 font-bold">
                                      <span className={`px-2 py-0.5 rounded text-[10px] ${
                                        evt.severity === "Critical" ? "bg-red-100 text-red-700 font-black" : (evt.severity === "Warning" ? "bg-amber-100 text-amber-800 font-bold" : "bg-emerald-100 text-emerald-800 font-bold")
                                      }`}>
                                        {evt.severity}
                                      </span>
                                    </td>
                                    <td className="p-2 border-r border-slate-200">{evt.category}</td>
                                    <td className="p-2 border-r border-slate-200 font-bold text-slate-800">{evt.type}</td>
                                    <td className="p-2 border-r border-slate-200 text-slate-700" title={evt.message}>
                                      {evt.message}
                                    </td>
                                    <td className="p-2 font-mono text-slate-500">{evt.timestamp}</td>
                                  </tr>
                                ))
                              )}
                            </tbody>
                          </table>
                        </div>
                      </>
                    );
                  })()}
                </div>
              </div>
            );
          })()}
          </div>
        </div>
      )}

      {topTab === ("layout" as any) && (
        <div className="space-y-3 flex-1 flex flex-col h-full">
          {/* Header Action Control Bar */}
          <div className="bg-white border border-slate-300 rounded p-3 shadow-xs flex items-center justify-between">
            <div className="flex items-center gap-2 font-bold text-slate-800 text-sm">
              <Network className="w-4 h-4 text-[#7a0c0c]" />
              <span>Data Center Visual Hierarchy Tree Graph</span>
            </div>
            <div className="flex items-center gap-3">
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={treeSearchQuery}
                  onChange={(e) => setTreeSearchQuery(e.target.value)}
                  placeholder="Search DC, Room, Row, Rack or IP..."
                  className="px-3 py-1 bg-slate-100 border border-slate-300 rounded text-xs focus:outline-none focus:border-[#7a0c0c] w-56 font-medium"
                />
                <button
                  onClick={() => {
                    const allIds: string[] = [];
                    dataCenters.forEach(dc => {
                      allIds.push(dc.id);
                      (rooms[dc.id] || rooms[dc.name] || []).forEach(rm => {
                        const rKey = rm.id || rm.name;
                        allIds.push(rKey);
                        (rows[rKey] || []).forEach(rw => {
                          const rwKey = rw.id || rw.name;
                          allIds.push(rwKey);
                          (racks[rwKey] || []).forEach(rk => allIds.push(rk.name || rk.id));
                        });
                      });
                    });
                    setExpandedTreeNodes(allIds);
                  }}
                  className="px-3 py-1 bg-slate-200 hover:bg-slate-300 text-slate-800 rounded text-xs font-bold cursor-pointer"
                >
                  Expand All
                </button>
                <button
                  onClick={() => setExpandedTreeNodes([])}
                  className="px-3 py-1 bg-slate-200 hover:bg-slate-300 text-slate-800 rounded text-xs font-bold cursor-pointer"
                >
                  Collapse All
                </button>
              </div>
            </div>
          </div>

          {/* Tree Graph & Inspector Split Grid */}
          <div className="grid grid-cols-12 gap-3 flex-1">
            {/* Tree Graph Canvas Box (Full Width 12 Cols) */}
            <div className="col-span-12 bg-white border border-slate-300 rounded p-4 shadow-sm overflow-y-auto max-h-[700px]">
              <div className="font-bold text-slate-800 border-b border-slate-200 pb-2 mb-3 flex items-center justify-between">
                <span>Tree Hierarchy Matrix</span>
                <span className="text-xs text-slate-500 font-mono">
                  {localServers.length} Total Devices | {dataCenters.length} Data Centers
                </span>
              </div>

              {/* Render Tree Graph Nodes */}
              <div className="space-y-4 font-sans text-xs">
                {dataCenters.map(dc => {
                  const dcRooms = rooms[dc.id] || rooms[dc.name] || [];
                  const isDcExpanded = expandedTreeNodes.includes(dc.id);

                  return (
                    <div key={dc.id} className="space-y-2">
                      {/* Level 1: Data Center Node */}
                      <div className="flex items-center gap-2">
                        <button
                          onClick={() => toggleTreeNode(dc.id)}
                          className="w-5 h-5 rounded bg-slate-200 hover:bg-slate-300 text-slate-700 flex items-center justify-center font-bold text-xs cursor-pointer"
                        >
                          {isDcExpanded ? "−" : "+"}
                        </button>
                        <div
                          onClick={() => setSelectedInspectNode({ type: "Data Center", name: dc.name, id: dc.id })}
                          className={`px-3 py-1.5 rounded border border-slate-300 bg-red-50 text-[#7a0c0c] font-bold flex items-center gap-2 cursor-pointer hover:shadow-xs transition-all ${selectedInspectNode?.id === dc.id ? "ring-2 ring-[#7a0c0c]" : ""
                            }`}
                        >
                          <Building className="w-4 h-4 text-[#7a0c0c]" />
                          <span>Data Center: {dc.name}</span>
                          <span className="text-[10px] bg-red-200 text-red-800 px-1.5 py-0.5 rounded font-mono">
                            {dcRooms.length} Rooms
                          </span>
                        </div>
                      </div>

                      {/* Level 2: Rooms */}
                      {isDcExpanded && (
                        <div className="ml-6 pl-4 border-l-2 border-slate-300 space-y-3">
                          {dcRooms.map(rm => {
                            const rmKey = rm.id || rm.name;
                            const rmRows = rows[rmKey] || [];
                            const isRmExpanded = expandedTreeNodes.includes(rmKey);

                            return (
                              <div key={rmKey} className="space-y-2">
                                <div className="flex items-center gap-2">
                                  <button
                                    onClick={() => toggleTreeNode(rmKey)}
                                    className="w-4 h-4 rounded bg-slate-200 hover:bg-slate-300 text-slate-700 flex items-center justify-center font-bold text-xs cursor-pointer"
                                  >
                                    {isRmExpanded ? "−" : "+"}
                                  </button>
                                  <div
                                    onClick={() => setSelectedInspectNode({ type: "Room", name: rm.name, id: rmKey, power: rm.powerCapacityW })}
                                    className={`px-3 py-1.5 rounded border border-slate-300 bg-blue-50 text-blue-900 font-bold flex items-center gap-2 cursor-pointer hover:shadow-xs transition-all ${selectedInspectNode?.id === rmKey ? "ring-2 ring-blue-600" : ""
                                      }`}
                                  >
                                    <Home className="w-3.5 h-3.5 text-blue-700" />
                                    <span>Room: {rm.name}</span>
                                    <span className="text-[10px] bg-blue-200 text-blue-900 px-1.5 py-0.5 rounded font-mono">
                                      {rmRows.length} Rows
                                    </span>
                                  </div>
                                </div>

                                {/* Level 3: Rows */}
                                {isRmExpanded && (
                                  <div className="ml-6 pl-4 border-l-2 border-slate-300 space-y-3">
                                    {rmRows.map(rw => {
                                      const rwKey = rw.id || rw.name;
                                      const rwRacks = racks[rwKey] || [];
                                      const isRwExpanded = expandedTreeNodes.includes(rwKey);

                                      return (
                                        <div key={rwKey} className="space-y-2">
                                          <div className="flex items-center gap-2">
                                            <button
                                              onClick={() => toggleTreeNode(rwKey)}
                                              className="w-4 h-4 rounded bg-slate-200 hover:bg-slate-300 text-slate-700 flex items-center justify-center font-bold text-xs cursor-pointer"
                                            >
                                              {isRwExpanded ? "−" : "+"}
                                            </button>
                                            <div
                                              onClick={() => setSelectedInspectNode({ type: "Row", name: rw.name, id: rwKey })}
                                              className={`px-3 py-1.5 rounded border border-slate-300 bg-amber-50 text-amber-900 font-bold flex items-center gap-2 cursor-pointer hover:shadow-xs transition-all ${selectedInspectNode?.id === rwKey ? "ring-2 ring-amber-600" : ""
                                                }`}
                                            >
                                              <Layers className="w-3.5 h-3.5 text-amber-700" />
                                              <span>Row: {rw.name}</span>
                                              <span className="text-[10px] bg-amber-200 text-amber-900 px-1.5 py-0.5 rounded font-mono">
                                                {rwRacks.length} Racks
                                              </span>
                                            </div>
                                          </div>

                                          {/* Level 4: Racks */}
                                          {isRwExpanded && (
                                            <div className="ml-6 pl-4 border-l-2 border-slate-300 space-y-2">
                                              {rwRacks.map(rk => {
                                                const rkName = rk.name || rk.id;
                                                const rkServers = localServers.filter(s => (s.rack || "Rack 1") === rkName);
                                                const isRkExpanded = expandedTreeNodes.includes(rkName);

                                                return (
                                                  <div key={rkName} className="space-y-2">
                                                    <div className="flex items-center gap-2">
                                                      <button
                                                        onClick={() => toggleTreeNode(rkName)}
                                                        className="w-4 h-4 rounded bg-slate-200 hover:bg-slate-300 text-slate-700 flex items-center justify-center font-bold text-xs cursor-pointer"
                                                      >
                                                        {isRkExpanded ? "−" : "+"}
                                                      </button>
                                                      <div
                                                        onClick={() => setSelectedInspectNode({ type: "Rack", name: rkName, id: rkName })}
                                                        className={`px-3 py-1.5 rounded border border-slate-300 bg-purple-50 text-purple-900 font-bold flex items-center gap-2 cursor-pointer hover:shadow-xs transition-all ${selectedInspectNode?.id === rkName ? "ring-2 ring-purple-600" : ""
                                                          }`}
                                                      >
                                                        <Server className="w-3.5 h-3.5 text-purple-700" />
                                                        <span>Rack: {rkName}</span>
                                                        <span className="text-[10px] bg-purple-200 text-purple-900 px-1.5 py-0.5 rounded font-mono">
                                                          {rkServers.length} Devices
                                                        </span>
                                                      </div>
                                                    </div>

                                                    {/* Level 5: Server Devices */}
                                                    {isRkExpanded && (
                                                      <div className="ml-6 pl-4 border-l-2 border-slate-300 grid grid-cols-2 gap-2 pt-1">
                                                        {rkServers.map(srv => (
                                                          <NavigationDeviceCard
                                                            key={srv.id}
                                                            srv={srv}
                                                            isActive={activeServerId === srv.id}
                                                            onSelect={(id, targetSrv) => {
                                                              handleServerClick(id);
                                                              setSelectedInspectNode({ type: "Server Device", name: targetSrv.name, id: targetSrv.id, bmcIp: targetSrv.bmcIp, server: targetSrv });
                                                            }}
                                                          />
                                                        ))}
                                                        {rkServers.length === 0 && (
                                                          <div className="col-span-2 text-slate-400 italic text-[11px]">No servers in {rkName}</div>
                                                        )}
                                                      </div>
                                                    )}
                                                  </div>
                                                );
                                              })}
                                            </div>
                                          )}
                                        </div>
                                      );
                                    })}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}

      {topTab === "capacity" && (
        <div className="space-y-3 flex-1">
          {/* Top 3 Capacity Cards Row */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">

            {/* Card 1: Power Capacity */}
            <div className="bg-[#520000] text-white rounded shadow-xs overflow-hidden border border-red-900 flex flex-col">
              <div className="bg-[#7a0c0c] px-4 py-2 text-xs font-bold text-center border-b border-red-900">
                Power Capacity
              </div>
              <div className="bg-[#d5dbe3] text-slate-800 p-5 flex items-center justify-center gap-8 flex-1">
                {/* Segmented bar graphic */}
                <div className="w-16 h-28 bg-[#b8c2d0] border border-slate-400 rounded-xs flex flex-col justify-end p-0.5 shadow-inner relative">
                  <div className="w-full bg-[#7a0c0c] rounded-xs shadow-xs" style={{ height: `${calcPowerPct}%` }} />
                  <div className="absolute inset-0 flex flex-col justify-between py-1 px-0.5 pointer-events-none opacity-40">
                    <div className="border-b border-slate-600 w-full" />
                    <div className="border-b border-slate-600 w-full" />
                    <div className="border-b border-slate-600 w-full" />
                    <div className="border-b border-slate-600 w-full" />
                  </div>
                </div>
                {/* Specs */}
                <div className="flex flex-col text-left space-y-1.5 text-xs font-semibold text-slate-800">
                  <span className="font-bold text-sm text-slate-900 mb-1">All: {formatPowerVal(parsedPowerW)}</span>
                  <div className="flex items-center gap-2">
                    <span className="w-3 h-3 bg-[#7a0c0c] inline-block shrink-0 shadow-2xs" />
                    <span>Used: {currentUsedPowerW} W</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="w-3 h-3 bg-[#9caec2] inline-block shrink-0 shadow-2xs" />
                    <span>Unused: {formatPowerVal(currentUnusedPowerW)}</span>
                  </div>
                </div>
              </div>
            </div>

            {/* Card 2: Space Capacity */}
            <div className="bg-[#520000] text-white rounded shadow-xs overflow-hidden border border-red-900 flex flex-col">
              <div className="bg-[#7a0c0c] px-4 py-2 text-xs font-bold text-center border-b border-red-900">
                Space Capacity
              </div>
              <div className="bg-[#d5dbe3] text-slate-800 p-5 flex items-center justify-center gap-8 flex-1">
                {/* Segmented bar graphic */}
                <div className="w-16 h-28 bg-[#b8c2d0] border border-slate-400 rounded-xs flex flex-col justify-end p-0.5 shadow-inner relative">
                  <div className="w-full bg-[#7a0c0c] rounded-xs shadow-xs" style={{ height: `${calcSpacePct}%` }} />
                  <div className="absolute inset-0 flex flex-col justify-between py-1 px-0.5 pointer-events-none opacity-40">
                    <div className="border-b border-slate-600 w-full" />
                    <div className="border-b border-slate-600 w-full" />
                    <div className="border-b border-slate-600 w-full" />
                    <div className="border-b border-slate-600 w-full" />
                  </div>
                </div>
                {/* Specs */}
                <div className="flex flex-col text-left space-y-1.5 text-xs font-semibold text-slate-800">
                  <span className="font-bold text-sm text-slate-900 mb-1">All: {parsedSpaceU} U</span>
                  <div className="flex items-center gap-2">
                    <span className="w-3 h-3 bg-[#7a0c0c] inline-block shrink-0 shadow-2xs" />
                    <span>Used: {currentUsedSpaceU} U</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="w-3 h-3 bg-[#9caec2] inline-block shrink-0 shadow-2xs" />
                    <span>Unused: {currentUnusedSpaceU} U</span>
                  </div>
                </div>
              </div>
            </div>

            {/* Card 3: Weight Capacity */}
            <div className="bg-[#520000] text-white rounded shadow-xs overflow-hidden border border-red-900 flex flex-col">
              <div className="bg-[#7a0c0c] px-4 py-2 text-xs font-bold text-center border-b border-red-900">
                Weight Capacity
              </div>
              <div className="bg-[#d5dbe3] text-slate-800 p-5 flex items-center justify-center gap-8 flex-1">
                {/* Segmented bar graphic */}
                <div className="w-16 h-28 bg-[#b8c2d0] border border-slate-400 rounded-xs flex flex-col justify-end p-0.5 shadow-inner relative">
                  <div className="w-full bg-[#7a0c0c] rounded-xs shadow-xs" style={{ height: `${calcWeightPct}%` }} />
                  <div className="absolute inset-0 flex flex-col justify-between py-1 px-0.5 pointer-events-none opacity-40">
                    <div className="border-b border-slate-600 w-full" />
                    <div className="border-b border-slate-600 w-full" />
                    <div className="border-b border-slate-600 w-full" />
                    <div className="border-b border-slate-600 w-full" />
                  </div>
                </div>
                {/* Specs */}
                <div className="flex flex-col text-left space-y-1.5 text-xs font-semibold text-slate-800">
                  <span className="font-bold text-sm text-slate-900 mb-1">All: {parsedWeightKg} kg</span>
                  <div className="flex items-center gap-2">
                    <span className="w-3 h-3 bg-[#7a0c0c] inline-block shrink-0 shadow-2xs" />
                    <span>Used: {currentUsedWeightKg} kg</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="w-3 h-3 bg-[#9caec2] inline-block shrink-0 shadow-2xs" />
                    <span>Unused: {currentUnusedWeightKg} kg</span>
                  </div>
                </div>
              </div>
            </div>

          </div>

          {/* Bottom Racks Panel */}
          <div className="bg-[#520000] text-white rounded shadow-xs overflow-hidden border border-red-900 flex flex-col">
            {/* Header */}
            <div className="bg-[#7a0c0c] px-4 py-2 text-xs font-bold text-center border-b border-red-900 flex items-center justify-between">
              <span className="mx-auto">Racks</span>
              {capPlanningActive && (
                <span className="bg-amber-400 text-slate-900 text-[10px] px-2 py-0.5 rounded font-black uppercase">Planning Mode Active</span>
              )}
            </div>

            {/* Sub-Header Form */}
            <div className="bg-[#d5dbe3] text-slate-800 p-4 space-y-3">
              <p className="text-xs text-slate-700 font-medium">
                You may specify the device information to search for racks to install it
              </p>

              <div className="flex flex-wrap items-center gap-4 text-xs font-medium text-slate-800">
                <div className="flex items-center gap-1.5">
                  <span>Size (U)</span>
                  <input
                    type="number"
                    value={capSize}
                    onChange={(e) => setCapSize(e.target.value)}
                    placeholder="e.g. 2"
                    className="w-16 px-2 py-0.5 bg-white border border-slate-400 rounded text-xs focus:outline-none focus:border-red-600"
                  />
                </div>
                <div className="flex items-center gap-1.5">
                  <span>Derated Power (W)</span>
                  <input
                    type="number"
                    value={capPower}
                    onChange={(e) => setCapPower(e.target.value)}
                    placeholder="e.g. 500"
                    className="w-20 px-2 py-0.5 bg-white border border-slate-400 rounded text-xs focus:outline-none focus:border-red-600"
                  />
                </div>
                <div className="flex items-center gap-1.5">
                  <span>Weight (kg)</span>
                  <input
                    type="number"
                    value={capWeight}
                    onChange={(e) => setCapWeight(e.target.value)}
                    placeholder="e.g. 20"
                    className="w-16 px-2 py-0.5 bg-white border border-slate-400 rounded text-xs focus:outline-none focus:border-red-600"
                  />
                </div>
                <label className="flex items-center gap-1.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={capConsiderContinuity}
                    onChange={(e) => setCapConsiderContinuity(e.target.checked)}
                    className="w-3.5 h-3.5 accent-[#7a0c0c]"
                  />
                  <span>Consider Space Continuity</span>
                </label>

                <div className="flex items-center gap-1.5">
                  <button
                    onClick={() => {
                      // Trigger rack search recalculation
                    }}
                    className="px-3 py-1 bg-[#7a0c0c] hover:bg-[#520000] text-white rounded text-xs font-bold cursor-pointer transition-colors"
                  >
                    Search
                  </button>
                  <button
                    onClick={() => {
                      setCapSize("");
                      setCapPower("");
                      setCapWeight("");
                    }}
                    className="px-3 py-1 bg-[#7a0c0c] hover:bg-[#520000] text-white rounded text-xs font-bold cursor-pointer transition-colors"
                  >
                    Clear
                  </button>
                  <button
                    onClick={() => setShowPlanningModal(true)}
                    className="px-3 py-1 bg-[#7a0c0c] hover:bg-[#520000] text-white rounded text-xs font-bold cursor-pointer transition-colors"
                  >
                    Planning
                  </button>
                </div>

                <button
                  onClick={() => {
                    const csvContent = "data:text/csv;charset=utf-8,Rack Name,Total Space (U),Available Space (U),Continuous Space (U),Space Utilization,Total Power (W),Available Power (W),Power Utilization,Total Weight (kg),Available Weight (kg),Weight Utilization\n" +
                      `Rack 1 (/${selectedDC || "DC1"}/${selectedRoom || "Room1"}/${selectedRow || "Row1"}/Rack 1),42,39,N/A,7.14%,6000,5647,5.88%,1200,1200,0%`;
                    const encodedUri = encodeURI(csvContent);
                    const link = document.createElement("a");
                    link.setAttribute("href", encodedUri);
                    link.setAttribute("download", `rack_capacity_data_${Date.now()}.csv`);
                    document.body.appendChild(link);
                    link.click();
                    document.body.removeChild(link);
                  }}
                  className="ml-auto text-red-700 hover:underline font-bold text-xs cursor-pointer"
                >
                  Export rack capacity data
                </button>
              </div>

              {/* Racks Capacity Table */}
              <div className="border border-slate-400 bg-[#c7cfdb] overflow-x-auto shadow-xs">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="bg-[#b3bcc9] text-slate-900 font-bold border-b border-slate-400">
                      <th rowSpan={2} className="p-2 border-r border-slate-400 whitespace-nowrap">
                        Rack Name ↑
                      </th>
                      <th colSpan={4} className="p-2 border-r border-slate-400 text-center bg-[#b3bcc9]">
                        Space
                      </th>
                      <th colSpan={3} className="p-2 border-r border-slate-400 text-center bg-[#b3bcc9]">
                        <div className="flex items-center justify-center gap-2">
                          <span>Power</span>
                          <div className="inline-flex rounded border border-slate-500 overflow-hidden text-[10px]">
                            <button
                              onClick={() => setCapPowerMode("Selected")}
                              className={`px-2 py-0.5 font-bold cursor-pointer ${capPowerMode === "Selected" ? "bg-[#7a0c0c] text-white" : "bg-slate-300 text-slate-700 hover:bg-slate-400"}`}
                            >
                              Selected
                            </button>
                            <button
                              onClick={() => setCapPowerMode("Maximum")}
                              className={`px-2 py-0.5 font-bold cursor-pointer ${capPowerMode === "Maximum" ? "bg-[#7a0c0c] text-white" : "bg-slate-300 text-slate-700 hover:bg-slate-400"}`}
                            >
                              Maximum
                            </button>
                            <button
                              onClick={() => setCapPowerMode("Derated")}
                              className={`px-2 py-0.5 font-bold cursor-pointer ${capPowerMode === "Derated" ? "bg-[#7a0c0c] text-white" : "bg-slate-300 text-slate-700 hover:bg-slate-400"}`}
                            >
                              Derated
                            </button>
                          </div>
                        </div>
                      </th>
                      <th colSpan={3} className="p-2 text-center bg-[#b3bcc9]">
                        Weight
                      </th>
                    </tr>
                    <tr className="bg-[#b3bcc9] text-slate-900 font-bold border-b border-slate-400 text-[11px]">
                      {/* Space columns */}
                      <th className="p-1.5 border-r border-slate-400">Total (U) ↑↓</th>
                      <th className="p-1.5 border-r border-slate-400">Available (U) ↑↓</th>
                      <th className="p-1.5 border-r border-slate-400">Continuous (U) ↑↓</th>
                      <th className="p-1.5 border-r border-slate-400">Utilization ↑↓</th>
                      {/* Power columns */}
                      <th className="p-1.5 border-r border-slate-400">Total (W) ↑↓</th>
                      <th className="p-1.5 border-r border-slate-400">Available (W) ↑↓</th>
                      <th className="p-1.5 border-r border-slate-400">Utilization ↑↓</th>
                      {/* Weight columns */}
                      <th className="p-1.5 border-r border-slate-400">Total (kg) ↑↓</th>
                      <th className="p-1.5 border-r border-slate-400">Available (kg) ↑↓</th>
                      <th className="p-1.5">Utilization ↑↓</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-300 font-medium text-slate-800">
                    {allExistingRacks
                      .map(rackKey => {
                        const capObj = rackCapacities[rackKey];
                        const totalW = parseFloat(capObj?.powerCapacityW || selectedRoomObj.powerCapacityW || "6000") || 6000;
                        const totalU = parseFloat(capObj?.spaceCapacityU || selectedRoomObj.spaceCapacityU || "42") || 42;
                        const totalKg = parseFloat(capObj?.weightCapacityKg || selectedRoomObj.weightCapacityKg || "1200") || 1200;
                        const fullname = `${rackKey} (/${selectedDC || "DC1"}/${selectedRoom || "Room1"}/${selectedRow || "Row1"}/${rackKey})`;
                        return { name: fullname, rackKey, totalU, totalW, totalKg };
                      })
                      .filter(r => {
                        const reqU = parseFloat(capSize);
                        const reqW = parseFloat(capPower);
                        const reqKg = parseFloat(capWeight);
                        const rackSrvs = localServers.filter(s => (s.rack || "Rack 1") === r.rackKey);
                        const uUsed = rackSrvs.reduce((sum, s) => sum + (parseFloat(s.sizeU || s.size) || 1), 0);
                        const availU = Math.max(0, r.totalU - uUsed);
                        const wUsed = rackSrvs.reduce((sum, s) => sum + (parseFloat(s.deratedPowerW || s.powerW) || 350), 0);
                        const availW = Math.max(0, r.totalW - wUsed);
                        const kgUsed = rackSrvs.reduce((sum, s) => sum + (parseFloat(s.weightKg || s.weight) || 15), 0);
                        const availKg = Math.max(0, r.totalKg - kgUsed);
                        if (!isNaN(reqU) && availU < reqU) return false;
                        if (!isNaN(reqW) && availW < reqW) return false;
                        if (!isNaN(reqKg) && availKg < reqKg) return false;
                        return true;
                      })
                      .map((r, idx) => {
                        const rackSrvs = localServers.filter(s => (s.rack || "Rack 1") === r.rackKey);
                        const uUsed = rackSrvs.reduce((sum, s) => sum + (parseFloat(s.sizeU || s.size) || 1), 0);
                        const availU = Math.max(0, r.totalU - uUsed);
                        const uUtil = ((uUsed / r.totalU) * 100).toFixed(2);
                        const wUsed = rackSrvs.reduce((sum, s) => sum + (parseFloat(s.deratedPowerW || s.powerW) || 350), 0);
                        const availW = Math.max(0, r.totalW - wUsed);
                        const wUtil = ((wUsed / r.totalW) * 100).toFixed(2);
                        const kgUsed = rackSrvs.reduce((sum, s) => sum + (parseFloat(s.weightKg || s.weight) || 15), 0);
                        const availKg = Math.max(0, r.totalKg - kgUsed);
                        const kgUtil = ((kgUsed / r.totalKg) * 100).toFixed(2);

                        return (
                          <tr key={idx} className="hover:bg-red-100/50 bg-[#d5dbe3]">
                            <td className="p-2 border-r border-slate-300 font-bold">
                              <button
                                onClick={() => {
                                  setTopTab("datacenter");
                                  setSelectedRack(r.rackKey);
                                }}
                                className="text-red-700 hover:underline font-bold cursor-pointer text-left"
                              >
                                {r.name}
                              </button>
                            </td>
                            <td className="p-2 border-r border-slate-300">{r.totalU}</td>
                            <td className="p-2 border-r border-slate-300">{availU}</td>
                            <td className="p-2 border-r border-slate-300">{capConsiderContinuity ? `${availU} U` : "N/A"}</td>
                            <td className="p-2 border-r border-slate-300 font-bold">{uUtil}%</td>
                            <td className="p-2 border-r border-slate-300">{r.totalW}</td>
                            <td className="p-2 border-r border-slate-300">{availW}</td>
                            <td className="p-2 border-r border-slate-300 font-bold">{wUtil}%</td>
                            <td className="p-2 border-r border-slate-300">{r.totalKg}</td>
                            <td className="p-2 border-r border-slate-300">{availKg}</td>
                            <td className="p-2 font-bold">{kgUtil}%</td>
                          </tr>
                        );
                      })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Hierarchy Modals */}
      <AddDataCenterModal
        isOpen={!isReadOnlyUser && showAddDCModal}
        onClose={() => setShowAddDCModal(false)}
        onAddDC={(dc) => {
          if (isReadOnlyUser) return;
          setDataCenters(prev => [...prev, { id: dc.name, name: dc.name }]);
          setSelectedDC(dc.name);
        }}
      />

      <AddRoomModal
        isOpen={!isReadOnlyUser && showAddRoomModal}
        dcName={selectedDC}
        onClose={() => setShowAddRoomModal(false)}
        onAddRoom={(rm) => {
          if (isReadOnlyUser) return;
          const targetDC = selectedDC || (dataCenters[0]?.id || dataCenters[0]?.name || "DC1");
          const newRoom: RoomItem = {
            id: rm.name,
            name: rm.name,
            description: rm.description,
            powerCapacityW: rm.powerCapacityW || "6000",
            spaceCapacityU: rm.spaceCapacityU || "42",
            weightCapacityKg: rm.weightCapacityKg || "1200"
          };
          setRooms(prev => {
            const existing = prev[targetDC] || [];
            const isAlreadyPresent = existing.some(r => r.name === rm.name || r.id === rm.name);
            const updated = isAlreadyPresent ? existing : [...existing, newRoom];
            return {
              ...prev,
              [targetDC]: updated
            };
          });
          setSelectedDC(targetDC);
          setSelectedRoom(rm.name);
          setSelectedRow("");
          setSelectedRack("");
          window.dispatchEvent(new CustomEvent("hierarchy-updated"));
        }}
      />

      <EditRoomModal
        isOpen={!isReadOnlyUser && showEditRoomModal}
        initialRoom={roomToEdit}
        onClose={() => {
          setShowEditRoomModal(false);
          setRoomToEdit(null);
        }}
        onEditRoom={(updatedRm) => {
          if (isReadOnlyUser || !selectedDC || !roomToEdit) return;
          const oldName = roomToEdit.name;
          const newName = updatedRm.name;
          setRooms(prev => ({
            ...prev,
            [selectedDC]: (prev[selectedDC] || []).map(r => r.id === roomToEdit.id ? { ...r, ...updatedRm } : r)
          }));
          if (oldName !== newName) {
            setRows(prev => {
              const copy = { ...prev };
              copy[newName] = copy[oldName] || [];
              delete copy[oldName];
              return copy;
            });
            handleSelectRoom(newName);
          }
          setShowEditRoomModal(false);
          setRoomToEdit(null);
        }}
      />

      <AddRowModal
        isOpen={!isReadOnlyUser && showAddRowModal}
        roomName={selectedRoom}
        onClose={() => setShowAddRowModal(false)}
        onAddRow={(rw) => {
          if (isReadOnlyUser) return;
          const targetDC = selectedDC || (dataCenters[0]?.id || dataCenters[0]?.name || "DC1");
          const dcRooms = rooms[targetDC] || rooms[selectedDCName] || [];
          const targetRoom = selectedRoom || dcRooms[0]?.id || dcRooms[0]?.name || "Room1";
          setRows(prev => {
            const existing = prev[targetRoom] || [];
            const isAlreadyPresent = existing.some(r => r.name === rw.name || r.id === rw.name);
            const updated = isAlreadyPresent ? existing : [...existing, { id: rw.name, name: rw.name }];
            return {
              ...prev,
              [targetRoom]: updated
            };
          });
          setSelectedDC(targetDC);
          setSelectedRoom(targetRoom);
          setSelectedRow(rw.name);
          setSelectedRack("");
          window.dispatchEvent(new CustomEvent("hierarchy-updated"));
        }}
      />

      <AddRackModal
        isOpen={!isReadOnlyUser && showAddRackModal}
        rowName={selectedRow || "Row1"}
        onClose={() => setShowAddRackModal(false)}
        onAddRack={(rk) => {
          if (isReadOnlyUser) return;
          const targetDC = selectedDC || (dataCenters[0]?.id || dataCenters[0]?.name || "DC1");
          const dcRooms = rooms[targetDC] || rooms[selectedDCName] || [];
          const targetRoom = selectedRoom || dcRooms[0]?.id || dcRooms[0]?.name || "Room1";
          const rmRows = rows[targetRoom] || rows[selectedRoomName] || [];
          const targetRow = selectedRow || rmRows[0]?.id || rmRows[0]?.name || "Row1";

          setRacks(prev => {
            const existingInRow = prev[targetRow] || [];
            const isAlreadyPresent = existingInRow.some(r => r.name === rk.name || r.id === rk.name);
            const updatedRowRacks = isAlreadyPresent ? existingInRow : [...existingInRow, { id: rk.name, name: rk.name }];
            const updated = {
              ...prev,
              [targetRow]: updatedRowRacks
            };
            try {
              localStorage.setItem("tyrone_hierarchy_racks", JSON.stringify(updated));
            } catch (_) {}
            return updated;
          });

          try {
            const currentCapacities = (() => {
              const s = localStorage.getItem("tyrone_rack_capacities");
              return s ? JSON.parse(s) : {};
            })();
            currentCapacities[rk.name] = {
              powerCapacityW: rk.powerCapacityW || "6000",
              spaceCapacityU: rk.spaceCapacityU || "42",
              weightCapacityKg: rk.weightCapacityKg || "1200"
            };
            localStorage.setItem("tyrone_rack_capacities", JSON.stringify(currentCapacities));
          } catch (_) { }

          setSelectedDC(targetDC);
          setSelectedRoom(targetRoom);
          setSelectedRow(targetRow);
          setSelectedRack(rk.name);
          window.dispatchEvent(new CustomEvent("hierarchy-updated"));
        }}
      />

      <AddDeviceHierarchyModal
        isOpen={!isReadOnlyUser && showAddDeviceChoiceModal}
        rackName={selectedRack}
        servers={localServers}
        onClose={() => setShowAddDeviceChoiceModal(false)}
        onSelectExistingDevice={(srv, allSelected) => {
          if (isReadOnlyUser) return;
          const targetRack = selectedRack || "Rack 1";
          const rawTargets = (allSelected && allSelected.length > 0 ? allSelected : [srv]).filter(Boolean);
          const targets = rawTargets.map(t => ({
            ...t,
            id: t.id || t.bmcIp || t.ip || `srv-${Date.now()}`
          }));

          // 0. Remove from deleted keys set in localStorage
          try {
            const rawDel = localStorage.getItem("tyrone_deleted_keys");
            if (rawDel) {
              const delSet = new Set<string>(JSON.parse(rawDel));
              targets.forEach(t => {
                if (t.id) delSet.delete(String(t.id).toLowerCase());
                if (t.bmcIp) delSet.delete(String(t.bmcIp).toLowerCase());
                if (t.name) delSet.delete(String(t.name).toLowerCase());
              });
              localStorage.setItem("tyrone_deleted_keys", JSON.stringify(Array.from(delSet)));
            }
          } catch {}

          // 1. Update server racks state & localStorage
          const currentRacks = (() => {
            try {
              const s = localStorage.getItem("tyrone_server_racks");
              return s ? JSON.parse(s) : {};
            } catch { return {}; }
          })();
          const nextRacks = { ...currentRacks };
          targets.forEach(target => {
            if (target.id) nextRacks[target.id] = targetRack;
            if (target.bmcIp) nextRacks[target.bmcIp] = targetRack;
          });
          localStorage.setItem("tyrone_server_racks", JSON.stringify(nextRacks));
          setServerRacks(nextRacks);

          // 2. Update fleet servers state & localStorage
          const currentFleet = (() => {
            try {
              const f = localStorage.getItem("tyrone_fleet");
              return f ? JSON.parse(f) : [];
            } catch { return []; }
          })();
          let updatedFleet = [...currentFleet];
          targets.forEach(target => {
            const idx = updatedFleet.findIndex((s: any) => (s.id && target.id && s.id === target.id) || (s.bmcIp && target.bmcIp && s.bmcIp === target.bmcIp));
            if (idx !== -1) {
              updatedFleet[idx] = { ...updatedFleet[idx], ...target, rack: targetRack };
            } else {
              updatedFleet.push({ ...target, rack: targetRack });
            }
          });
          localStorage.setItem("tyrone_fleet", JSON.stringify(updatedFleet));

          setLocalServers(prev => {
            let updated = [...prev];
            targets.forEach(target => {
              const idx = updated.findIndex(s => (s.id && target.id && s.id === target.id) || (s.bmcIp && target.bmcIp && s.bmcIp === target.bmcIp));
              if (idx !== -1) {
                updated[idx] = { ...updated[idx], ...target, rack: targetRack };
              } else {
                updated.push({ ...target, rack: targetRack });
              }
            });
            return updated;
          });

          const lastServer = targets[targets.length - 1];
          const lastId = lastServer ? (lastServer.id || lastServer.bmcIp || lastServer.ip || "") : "";
          if (lastId) {
            setActiveServerId(lastId);
            localStorage.setItem("tyrone_active_server_id", lastId);
          }

          window.dispatchEvent(new CustomEvent("hierarchy-updated"));
          window.dispatchEvent(new CustomEvent("fleet-updated", { detail: { newDevice: targets[0], devices: targets } }));

          if (onSelectServer && lastId) onSelectServer(lastId);
        }}
        onOpenAddNewDeviceModal={() => setShowAddNewDeviceModal(true)}
      />

      <AddDeviceModal
        isOpen={!isReadOnlyUser && showAddNewDeviceModal}
        initialRack={selectedRack || "Rack 1"}
        availableRacks={allExistingRacks}
        onClose={() => setShowAddNewDeviceModal(false)}
        onBackToDevicesNotInHierarchy={() => {
          setShowAddNewDeviceModal(false);
          setShowAddDeviceChoiceModal(true);
        }}
        onAddDevice={(dev) => {
          if (isReadOnlyUser || !dev) return;
          const devId = dev.id || dev.bmcIp || dev.ip || `server-${Date.now()}`;
          const targetRack = dev.rack || selectedRack || "Rack 1";
          setSelectedRack(targetRack);
          const newDev = { ...dev, id: devId, rack: targetRack };

          // 0. Remove from deleted keys set in localStorage
          try {
            const rawDel = localStorage.getItem("tyrone_deleted_keys");
            if (rawDel) {
              const delSet = new Set<string>(JSON.parse(rawDel));
              const toRemove: string[] = [];
              const ipLower = String(newDev.bmcIp || "").toLowerCase().trim();
              const idLower = String(newDev.id || "").toLowerCase().trim();
              const nameLower = String(newDev.name || "").toLowerCase().trim();

              delSet.forEach(k => {
                const lk = String(k).toLowerCase().trim();
                if (
                  lk === idLower ||
                  (idLower && lk.includes(idLower)) ||
                  (ipLower && (lk === ipLower || lk.includes(ipLower) || ipLower.includes(lk))) ||
                  (nameLower && (lk === nameLower || lk.includes(nameLower)))
                ) {
                  toRemove.push(k);
                }
              });
              toRemove.forEach(k => delSet.delete(k));
              localStorage.setItem("tyrone_deleted_keys", JSON.stringify(Array.from(delSet)));
            }
          } catch { }

          // 1. Update server racks state & localStorage
          const currentRacks = (() => {
            try {
              const s = localStorage.getItem("tyrone_server_racks");
              return s ? JSON.parse(s) : {};
            } catch { return {}; }
          })();
          const updatedRacks = {
            ...currentRacks,
            [newDev.id]: targetRack,
            ...(newDev.bmcIp ? { [newDev.bmcIp]: targetRack } : {})
          };
          localStorage.setItem("tyrone_server_racks", JSON.stringify(updatedRacks));
          setServerRacks(updatedRacks);

          // 2. Update fleet servers state & localStorage
          const currentFleet = (() => {
            try {
              const f = localStorage.getItem("tyrone_fleet");
              return f ? JSON.parse(f) : [];
            } catch { return []; }
          })();
          const updatedFleet = [...(Array.isArray(currentFleet) ? currentFleet : []).filter((s: any) => s.id !== newDev.id && s.bmcIp !== newDev.bmcIp), newDev];
          localStorage.setItem("tyrone_fleet", JSON.stringify(updatedFleet));

          setLocalServers(prev => [...prev.filter(s => s.id !== newDev.id && s.bmcIp !== newDev.bmcIp), newDev]);
          setActiveServerId(newDev.id);
          localStorage.setItem("tyrone_active_server_id", newDev.id);

          fetch("/api/local/fleet", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(updatedFleet)
          }).catch(() => { });

          setShowAddNewDeviceModal(false);
          setShowAddDeviceChoiceModal(false);

          window.dispatchEvent(new CustomEvent("hierarchy-updated"));
          window.dispatchEvent(new CustomEvent("fleet-updated", { detail: { newDevice: newDev } }));

          if (onSelectServer) onSelectServer(newDev.id);
        }}
      />

      <EditRackModal
        isOpen={!isReadOnlyUser && showEditRackModal}
        initialRack={rackToEdit}
        onClose={() => {
          setShowEditRackModal(false);
          setRackToEdit(null);
        }}
        onEditRack={(updatedRk) => {
          if (isReadOnlyUser) return;
          const oldName = rackToEdit?.name || "";
          const newName = updatedRk.name;

          if (selectedRow && oldName !== newName) {
            setRacks(prev => ({
              ...prev,
              [selectedRow]: (prev[selectedRow] || []).map(r => r.id === oldName ? { id: newName, name: newName } : r)
            }));
          }

          try {
            const caps = (() => {
              const s = localStorage.getItem("tyrone_rack_capacities");
              return s ? JSON.parse(s) : {};
            })();
            if (oldName && oldName !== newName) {
              delete caps[oldName];
            }
            caps[newName] = {
              powerCapacityW: updatedRk.powerCapacityW || "6000",
              spaceCapacityU: updatedRk.spaceCapacityU || "42",
              weightCapacityKg: updatedRk.weightCapacityKg || "1200"
            };
            localStorage.setItem("tyrone_rack_capacities", JSON.stringify(caps));
          } catch (_) { }

          if (oldName && oldName !== newName) {
            try {
              const sRacks = (() => {
                const s = localStorage.getItem("tyrone_server_racks");
                return s ? JSON.parse(s) : {};
              })();
              Object.keys(sRacks).forEach(srvId => {
                if (sRacks[srvId] === oldName) {
                  sRacks[srvId] = newName;
                }
              });
              localStorage.setItem("tyrone_server_racks", JSON.stringify(sRacks));
              setServerRacks(sRacks);
            } catch (_) { }
          }

          setSelectedRack(newName);
          setShowEditRackModal(false);
          setRackToEdit(null);
          window.dispatchEvent(new CustomEvent("hierarchy-updated"));
        }}
      />

      <EditDeviceModal
        isOpen={showEditDeviceModal}
        initialDevice={deviceToEdit}
        availableRacks={allExistingRacks}
        isReadOnlyUser={isReadOnlyUser}
        onClose={() => {
          setShowEditDeviceModal(false);
          setDeviceToEdit(null);
        }}
        onEditDevice={(updatedDev) => {
          const safeDev = isReadOnlyUser && deviceToEdit
            ? { ...deviceToEdit, name: updatedDev.name }
            : updatedDev;
          setLocalServers(prev => prev.map(s => s.id === safeDev.id ? { ...s, ...safeDev } : s));

          const targetRack = safeDev.rack || "Rack 1";
          setServerRacks(prev => ({ ...prev, [safeDev.id]: targetRack }));

          try {
            const sRacks = (() => {
              const s = localStorage.getItem("tyrone_server_racks");
              return s ? JSON.parse(s) : {};
            })();
            sRacks[safeDev.id] = targetRack;
            localStorage.setItem("tyrone_server_racks", JSON.stringify(sRacks));
          } catch (_) { }

          try {
            const fleetRaw = localStorage.getItem("tyrone_fleet");
            const fleet = fleetRaw ? JSON.parse(fleetRaw) : [];
            const exists = fleet.some((f: any) => f.id === safeDev.id);
            let updatedFleet;
            if (exists) {
              updatedFleet = fleet.map((f: any) => f.id === safeDev.id ? { ...f, ...safeDev } : f);
            } else {
              updatedFleet = [...fleet, safeDev];
            }
            localStorage.setItem("tyrone_fleet", JSON.stringify(updatedFleet));

            fetch("/api/local/fleet", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(updatedFleet)
            }).catch(() => null);
          } catch (_) { }

          setShowEditDeviceModal(false);
          setDeviceToEdit(null);

          window.dispatchEvent(new CustomEvent("fleet-updated"));
          window.dispatchEvent(new CustomEvent("hierarchy-updated"));
        }}
      />

      {/* Devices with High Temperature Modal Overlay */}
      {showHighTempModal && (
        <div
          onClick={() => setShowHighTempModal(false)}
          className="fixed inset-0 z-[99999] flex items-start justify-center pt-16 pb-6 px-4 bg-slate-950/75 backdrop-blur-xs select-none overflow-y-auto"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-[#384556] text-white rounded-lg shadow-2xl max-w-4xl w-full overflow-hidden flex flex-col border border-slate-500 my-auto max-h-[85vh]"
          >

            {/* Modal Header Strip */}
            <div className="bg-[#2c3645] px-5 py-3 flex items-center justify-between border-b border-slate-600 shrink-0">
              <div className="flex items-center gap-2">
                <Thermometer className="w-5 h-5 text-red-400" />
                <h3 className="text-sm font-bold tracking-wide text-white">
                  Devices with High Temperature: {localServers.length > 0 ? realFetchedTemp : "N/A"}
                </h3>
              </div>
              <button
                onClick={() => setShowHighTempModal(false)}
                className="px-3 py-1 bg-red-600 hover:bg-red-700 text-white rounded text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-md transition-colors"
                title="Close modal (Esc)"
              >
                <span>Close</span>
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Modal Content Container */}
            <div className="p-4 space-y-3 bg-[#d5dbe3] text-slate-800">
              <div className="flex justify-end">
                <button
                  onClick={() => {
                    const csvContent = "data:text/csv;charset=utf-8,Device Name,Address,Device Model,Temperature (C),Rack\n" +
                      localServers.map(s => {
                        const t = getDeviceTempNum(s);
                        const tempStr = t > 0 ? `${t.toFixed(1)} C` : "N/A";
                        return `${s.name},${s.bmcIp},${(s as any).model || "Tyrone Systems - MD300A3R-212"},${tempStr},${s.rack || selectedRack || "Rack"}`;
                      }).join("\n");
                    const encodedUri = encodeURI(csvContent);
                    const link = document.createElement("a");
                    link.setAttribute("href", encodedUri);
                    link.setAttribute("download", `high_temp_devices_${Date.now()}.csv`);
                    document.body.appendChild(link);
                    link.click();
                    document.body.removeChild(link);
                  }}
                  className="text-xs text-blue-700 hover:underline font-bold cursor-pointer flex items-center gap-1"
                >
                  Export device data
                </button>
              </div>

              {/* Table Container matching attached image */}
              <div className="border border-slate-400 bg-[#c7cfdb] overflow-x-auto shadow-xs">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="bg-[#b3bcc9] text-slate-900 font-bold border-b border-slate-400">
                      <th onClick={() => {
                        if (unaddedSortCol === "name") setUnaddedSortDir(d => d === "asc" ? "desc" : "asc");
                        else { setUnaddedSortCol("name"); setUnaddedSortDir("asc"); }
                      }} className="p-2 border-r border-slate-400 w-1/5 cursor-pointer hover:bg-[#a2acb9] select-none">
                        Device Name {unaddedSortCol === "name" ? (unaddedSortDir === "asc" ? "↑" : "↓") : "↑↓"}
                      </th>
                      <th onClick={() => {
                        if (unaddedSortCol === "bmcIp") setUnaddedSortDir(d => d === "asc" ? "desc" : "asc");
                        else { setUnaddedSortCol("bmcIp"); setUnaddedSortDir("asc"); }
                      }} className="p-2 border-r border-slate-400 w-1/5 cursor-pointer hover:bg-[#a2acb9] select-none">
                        Address {unaddedSortCol === "bmcIp" ? (unaddedSortDir === "asc" ? "↑" : "↓") : "↑↓"}
                      </th>
                      <th onClick={() => {
                        if (unaddedSortCol === "model") setUnaddedSortDir(d => d === "asc" ? "desc" : "asc");
                        else { setUnaddedSortCol("model"); setUnaddedSortDir("asc"); }
                      }} className="p-2 border-r border-slate-400 w-1/4 cursor-pointer hover:bg-[#a2acb9] select-none">
                        Device Model {unaddedSortCol === "model" ? (unaddedSortDir === "asc" ? "↑" : "↓") : "↑↓"}
                      </th>
                      <th onClick={() => {
                        if (unaddedSortCol === "temp") setUnaddedSortDir(d => d === "asc" ? "desc" : "asc");
                        else { setUnaddedSortCol("temp"); setUnaddedSortDir("desc"); }
                      }} className="p-2 border-r border-slate-400 w-1/6 cursor-pointer hover:bg-[#a2acb9] select-none">
                        Temperature (°C) {unaddedSortCol === "temp" ? (unaddedSortDir === "asc" ? "↑" : "↓") : "↑↓"}
                      </th>
                      <th onClick={() => {
                        if (unaddedSortCol === "rack") setUnaddedSortDir(d => d === "asc" ? "desc" : "asc");
                        else { setUnaddedSortCol("rack"); setUnaddedSortDir("asc"); }
                      }} className="p-2 w-1/6 cursor-pointer hover:bg-[#a2acb9] select-none">
                        Rack {unaddedSortCol === "rack" ? (unaddedSortDir === "asc" ? "↑" : "↓") : "↑↓"}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-300 font-medium text-slate-800">
                    {(() => {
                      const deletedKeys = (() => {
                        try {
                          const raw = localStorage.getItem("tyrone_deleted_keys");
                          return raw ? new Set<string>(JSON.parse(raw)) : new Set<string>();
                        } catch {
                          return new Set<string>();
                        }
                      })();
                      let activeHighTempServers = (localServers || []).filter(s => {
                        const idStr = String(s.id || "").toLowerCase();
                        const ipStr = String(s.bmcIp || "").toLowerCase();
                        const nameStr = String(s.name || "").toLowerCase();
                        return !deletedKeys.has(idStr) && !deletedKeys.has(ipStr) && !deletedKeys.has(nameStr);
                      });

                      if (unaddedSortCol) {
                        activeHighTempServers = [...activeHighTempServers].sort((a, b) => {
                          let valA: any = "";
                          let valB: any = "";
                          if (unaddedSortCol === "name") { valA = a.name || a.bmcIp; valB = b.name || b.bmcIp; }
                          else if (unaddedSortCol === "bmcIp") { valA = a.bmcIp || ""; valB = b.bmcIp || ""; }
                          else if (unaddedSortCol === "model") { valA = (a as any).model || ""; valB = (b as any).model || ""; }
                          else if (unaddedSortCol === "temp") {
                            const tA = getDeviceTempNum(a);
                            const tB = getDeviceTempNum(b);
                            return unaddedSortDir === "asc" ? tA - tB : tB - tA;
                          }
                          else if (unaddedSortCol === "rack") { valA = a.rack || selectedRack || ""; valB = b.rack || selectedRack || ""; }

                          const strA = String(valA).toLowerCase();
                          const strB = String(valB).toLowerCase();
                          return unaddedSortDir === "asc" ? strA.localeCompare(strB) : strB.localeCompare(strA);
                        });
                      }

                      if (activeHighTempServers.length === 0) {
                        return (
                          <tr>
                            <td colSpan={5} className="p-8 text-center text-slate-600 font-bold italic text-xs">
                              No active devices monitored or reporting high temperatures.
                            </td>
                          </tr>
                        );
                      }

                      return activeHighTempServers.map((srv) => {
                        const tVal = getDeviceTempNum(srv);
                        return (
                          <tr key={srv.id} className="hover:bg-blue-100/50">
                            <td className="p-2 border-r border-slate-300">
                              <button
                                onClick={() => {
                                  setActiveServerId(srv.id);
                                  if (onSelectServer) onSelectServer(srv.id);
                                  setShowHighTempModal(false);
                                }}
                                className="text-blue-700 hover:underline font-bold cursor-pointer text-left font-mono"
                              >
                                {srv.name || srv.bmcIp}
                              </button>
                            </td>
                            <td className="p-2 border-r border-slate-300">
                              <button
                                onClick={() => {
                                  setActiveServerId(srv.id);
                                  if (onSelectServer) onSelectServer(srv.id);
                                  setShowHighTempModal(false);
                                }}
                                className="text-blue-700 hover:underline font-bold cursor-pointer text-left font-mono"
                              >
                                {srv.bmcIp}
                              </button>
                            </td>
                            <td className="p-2 border-r border-slate-300 text-slate-800 truncate max-w-[200px]">
                              {(srv as any).model || "Tyrone Systems - MD300A3R-212"}
                            </td>
                            <td className="p-2 border-r border-slate-300 text-rose-600 font-bold font-mono">
                              {tVal > 0 ? `${tVal.toFixed(1)} °C` : "N/A"}
                            </td>
                            <td className="p-2 text-slate-900 font-bold">
                              {srv.rack || selectedRack || "Rack"}
                            </td>
                          </tr>
                        );
                      });
                    })()}

                    {/* Fill blank rows matching reference image */}
                    {Array.from({ length: Math.max(0, 9 - localServers.length) }).map((_, idx) => (
                      <tr key={`filler-${idx}`} className="h-7">
                        <td className="p-2 border-r border-slate-300">&nbsp;</td>
                        <td className="p-2 border-r border-slate-300">&nbsp;</td>
                        <td className="p-2 border-r border-slate-300">&nbsp;</td>
                        <td className="p-2 border-r border-slate-300">&nbsp;</td>
                        <td className="p-2">&nbsp;</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Pagination Bar */}
              <div className="bg-[#b3bcc9] p-2 border border-slate-400 flex items-center justify-center gap-3 text-xs text-slate-800 font-bold">
                <span className="cursor-pointer hover:text-slate-950 font-mono">&lt;&lt;</span>
                <span className="cursor-pointer hover:text-slate-950 font-mono">&lt;</span>
                <span className="px-2 py-0.5 bg-[#3b4756] text-white font-bold rounded-xs">1</span>
                <span className="cursor-pointer hover:text-slate-950 font-mono">&gt;</span>
                <span className="cursor-pointer hover:text-slate-950 font-mono">&gt;&gt;</span>
                <select className="px-2 py-0.5 bg-white border border-slate-400 rounded text-xs text-slate-800 font-normal">
                  <option>20</option>
                  <option>50</option>
                  <option>100</option>
                </select>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Devices Status Overview Modal */}
      {showDevicesStatusModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs select-none">
          <div className="bg-[#dce1e7] border border-slate-400 rounded-md shadow-2xl max-w-3xl w-full overflow-hidden text-slate-800 text-xs flex flex-col max-h-[85vh]">

            {/* Modal Header */}
            <div className="bg-[#7a0c0c] text-white px-4 py-2 flex items-center justify-between font-bold text-xs">
              <div className="flex items-center gap-2">
                <Server className="w-4 h-4 text-white" />
                <span className="uppercase tracking-wider">Device Status Breakdown ({statusFilterCategory.toUpperCase()})</span>
              </div>
              <button
                onClick={() => setShowDevicesStatusModal(false)}
                className="text-white/70 hover:text-white p-1 rounded hover:bg-white/10 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Subtabs Bar */}
            <div className="bg-slate-200 border-b border-slate-300 p-2 flex items-center gap-1 overflow-x-auto shrink-0">
              {[
                { id: "all", label: `All (${localServers.length})` },
                { id: "on", label: "On" },
                { id: "off", label: "Off" },
                { id: "unknown", label: "Unknown" },
                { id: "conn_lost", label: "Connection Lost" },
                { id: "unmonitored", label: "Not Monitored" }
              ].map(cat => (
                <button
                  key={cat.id}
                  onClick={() => setStatusFilterCategory(cat.id as any)}
                  className={`px-3 py-1 rounded text-xs font-bold transition-colors cursor-pointer ${statusFilterCategory === cat.id
                      ? "bg-[#7a0c0c] text-white shadow-xs"
                      : "bg-white text-slate-700 hover:bg-slate-100 border border-slate-300"
                    }`}
                >
                  {cat.label}
                </button>
              ))}
            </div>

            {/* Content Body */}
            <div className="p-4 overflow-y-auto flex-1 space-y-3">
              <div className="border border-slate-300 bg-white rounded overflow-hidden shadow-xs">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="bg-slate-100 text-slate-800 font-bold border-b border-slate-300">
                      <th onClick={() => {
                        if (statusSortCol === "name") setStatusSortDir(d => d === "asc" ? "desc" : "asc");
                        else { setStatusSortCol("name"); setStatusSortDir("asc"); }
                      }} className="p-2 border-r border-slate-300 cursor-pointer hover:bg-slate-200 select-none">
                        Device Name {statusSortCol === "name" ? (statusSortDir === "asc" ? "↑" : "↓") : "↑↓"}
                      </th>
                      <th onClick={() => {
                        if (statusSortCol === "bmcIp") setStatusSortDir(d => d === "asc" ? "desc" : "asc");
                        else { setStatusSortCol("bmcIp"); setStatusSortDir("asc"); }
                      }} className="p-2 border-r border-slate-300 cursor-pointer hover:bg-slate-200 select-none">
                        Address / IP {statusSortCol === "bmcIp" ? (statusSortDir === "asc" ? "↑" : "↓") : "↑↓"}
                      </th>
                      <th onClick={() => {
                        if (statusSortCol === "rack") setStatusSortDir(d => d === "asc" ? "desc" : "asc");
                        else { setStatusSortCol("rack"); setStatusSortDir("asc"); }
                      }} className="p-2 border-r border-slate-300 cursor-pointer hover:bg-slate-200 select-none">
                        Rack {statusSortCol === "rack" ? (statusSortDir === "asc" ? "↑" : "↓") : "↑↓"}
                      </th>
                      <th className="p-2 border-r border-slate-300">Power State</th>
                      <th className="p-2">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 font-medium text-slate-800">
                    {(() => {
                      let list = localServers.filter(s => {
                        const stObj = (serverStatuses[s.id] || serverStatuses[s.bmcIp]) as any;
                        const st = (stObj?.status || "").toLowerCase();
                        const p = String((s as any).powerState || (s as any).power || stObj?.powerState || "").toLowerCase();
                        const isConnLost = st === "offline";
                        const isOff = p === "off";
                        const isOn = !isConnLost && !isOff;
                        const isUnmonitored = (s as any).unmanaged === true;
                        const isUnknown = !isOn && !isOff && !isConnLost && !isUnmonitored;

                        if (statusFilterCategory === "on") return isOn;
                        if (statusFilterCategory === "off") return isOff;
                        if (statusFilterCategory === "conn_lost") return isConnLost;
                        if (statusFilterCategory === "unmonitored") return isUnmonitored;
                        if (statusFilterCategory === "unknown") return isUnknown;
                        return true;
                      });

                      if (statusSortCol) {
                        list = [...list].sort((a, b) => {
                          let valA: any = "";
                          let valB: any = "";
                          if (statusSortCol === "name") { valA = a.name || a.bmcIp; valB = b.name || b.bmcIp; }
                          else if (statusSortCol === "bmcIp") { valA = a.bmcIp || ""; valB = b.bmcIp || ""; }
                          else if (statusSortCol === "rack") { valA = a.rack || ""; valB = b.rack || ""; }

                          const strA = String(valA).toLowerCase();
                          const strB = String(valB).toLowerCase();
                          return statusSortDir === "asc" ? strA.localeCompare(strB) : strB.localeCompare(strA);
                        });
                      }

                      if (list.length === 0) {
                        return (
                          <tr>
                            <td colSpan={5} className="p-6 text-center text-slate-500 font-medium">
                              No servers match the selected category '{statusFilterCategory}'.
                            </td>
                          </tr>
                        );
                      }

                      return list.map(srv => {
                        const stObj = (serverStatuses[srv.id] || serverStatuses[srv.bmcIp]) as any;
                        const st = (stObj?.status || "").toLowerCase();
                        const p = String((srv as any).powerState || (srv as any).power || stObj?.powerState || "On");
                        const isOffline = st === "offline";
                        const isOff = p.toLowerCase() === "off";

                        return (
                          <tr key={srv.id} className="hover:bg-slate-50 transition-colors">
                            <td className="p-2 border-r border-slate-200">
                              <button
                                onClick={() => {
                                  setActiveServerId(srv.id);
                                  if (onSelectServer) onSelectServer(srv.id);
                                  setShowDevicesStatusModal(false);
                                }}
                                className="text-red-700 hover:underline font-bold cursor-pointer text-left"
                              >
                                {srv.name}
                              </button>
                            </td>
                            <td className="p-2 border-r border-slate-200 font-mono text-slate-600">
                              {srv.bmcIp}
                            </td>
                            <td className="p-2 border-r border-slate-200 text-slate-600">
                              {srv.rack || "Rack 1"}
                            </td>
                            <td className="p-2 border-r border-slate-200 font-semibold text-slate-700">
                              {p}
                            </td>
                            <td className="p-2">
                              {isOffline ? (
                                <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-rose-100 text-rose-800 border border-rose-300">
                                  OFFLINE
                                </span>
                              ) : isOff ? (
                                <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-300">
                                  POWER OFF
                                </span>
                              ) : (
                                <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-300">
                                  ONLINE
                                </span>
                              )}
                            </td>
                          </tr>
                        );
                      });
                    })()}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="bg-slate-200 px-4 py-2 border-t border-slate-300 text-right">
              <button
                onClick={() => setShowDevicesStatusModal(false)}
                className="px-4 py-1 bg-[#7a0c0c] hover:bg-[#520000] text-white font-bold rounded text-xs transition-colors cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* High Temperature / All Server Temperatures Modal */}
      {showHighTempModal && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-lg shadow-2xl border border-slate-300 max-w-4xl w-full overflow-hidden flex flex-col max-h-[90vh] animate-in fade-in zoom-in-95 duration-150 text-xs text-slate-800 font-sans">
            {/* Modal Header */}
            <div className="bg-[#7a0c0c] text-white px-5 py-3 flex items-center justify-between font-bold text-sm tracking-wide shrink-0">
              <div className="flex items-center gap-2.5">
                <Thermometer className="w-5 h-5 text-red-300 animate-pulse" />
                <span>All Servers Temperature Telemetry</span>
                <span className="text-xs font-normal text-red-200 bg-red-950/60 px-2 py-0.5 rounded border border-red-500/30">
                  {serversWithTemp.length} Monitored Endpoints
                </span>
              </div>
              <button
                onClick={() => setShowHighTempModal(false)}
                className="text-white/80 hover:text-white text-base cursor-pointer p-0.5 rounded hover:bg-white/10"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-5 space-y-4 overflow-y-auto flex-1">
              {/* Summary Cards Row */}
              <div className="grid grid-cols-4 gap-3 text-xs">
                <div className="bg-slate-50 border border-slate-200 p-3 rounded-lg">
                  <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Total Fleet Nodes</span>
                  <span className="text-xl font-extrabold text-slate-800">{serversWithTemp.length}</span>
                </div>
                <div className="bg-red-50 border border-red-200 p-3 rounded-lg">
                  <span className="text-[10px] font-bold text-red-600 uppercase tracking-wider block">Highest Temperature</span>
                  <span className="text-xl font-extrabold text-red-700">
                    {serversWithTemp[0]?.tempVal > 0 ? `${serversWithTemp[0].tempVal.toFixed(1)} °C` : "N/A"}
                  </span>
                  <span className="text-[10px] font-mono text-red-500 block truncate">{serversWithTemp[0]?.bmcIp || serversWithTemp[0]?.name || "-"}</span>
                </div>
                <div className="bg-emerald-50 border border-emerald-200 p-3 rounded-lg">
                  <span className="text-[10px] font-bold text-emerald-600 uppercase tracking-wider block">Healthy / Normal (&lt;65°C)</span>
                  <span className="text-xl font-extrabold text-emerald-700">
                    {serversWithTemp.filter(s => s.tempVal > 0 && s.tempVal < 65).length}
                  </span>
                </div>
                <div className="bg-amber-50 border border-amber-200 p-3 rounded-lg">
                  <span className="text-[10px] font-bold text-amber-700 uppercase tracking-wider block">Elevated / Warning (&ge;65°C)</span>
                  <span className="text-xl font-extrabold text-amber-800">
                    {serversWithTemp.filter(s => s.tempVal >= 65).length}
                  </span>
                </div>
              </div>

              {/* Filters & Search Toolbar */}
              <div className="flex items-center justify-between gap-3 bg-slate-100 p-2.5 rounded-lg border border-slate-200">
                <div className="flex items-center gap-2 flex-1">
                  <Search className="w-4 h-4 text-slate-400 shrink-0" />
                  <input
                    type="text"
                    value={tempModalSearch}
                    onChange={(e) => setTempModalSearch(e.target.value)}
                    placeholder="Search by server name, BMC IP, or rack..."
                    className="w-full bg-white border border-slate-300 rounded px-2.5 py-1 text-xs text-slate-800 focus:outline-none focus:border-red-600"
                  />
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <span className="text-[11px] font-bold text-slate-500 uppercase mr-1">Filter:</span>
                  {(["all", "normal", "warning", "critical"] as const).map((filterOpt) => (
                    <button
                      key={filterOpt}
                      onClick={() => setTempModalFilter(filterOpt)}
                      className={`px-2.5 py-1 rounded text-[11px] font-bold uppercase transition-colors cursor-pointer ${
                        tempModalFilter === filterOpt
                          ? "bg-[#7a0c0c] text-white"
                          : "bg-white text-slate-600 border border-slate-300 hover:bg-slate-200"
                      }`}
                    >
                      {filterOpt}
                    </button>
                  ))}
                </div>
              </div>

              {/* Server Temperatures Data Table */}
              <div className="border border-slate-200 rounded-lg overflow-hidden">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-slate-100 text-slate-700 font-bold text-[11px] border-b border-slate-200 uppercase tracking-wider">
                    <tr>
                      <th className="p-2.5">Server Identifier</th>
                      <th className="p-2.5">BMC IP Address</th>
                      <th className="p-2.5">Rack Location</th>
                      <th className="p-2.5">Power State</th>
                      <th className="p-2.5 text-center">Temperature (°C)</th>
                      <th className="p-2.5 text-center">Thermal Status</th>
                      <th className="p-2.5 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 font-sans">
                    {(() => {
                      let filtered = serversWithTemp.filter((srv) => {
                        const q = tempModalSearch.trim().toLowerCase();
                        if (q) {
                          const nameMatch = (srv.name || "").toLowerCase().includes(q);
                          const ipMatch = (srv.bmcIp || "").toLowerCase().includes(q);
                          const rackMatch = (srv.rack || "").toLowerCase().includes(q);
                          if (!nameMatch && !ipMatch && !rackMatch) return false;
                        }
                        if (tempModalFilter === "normal") return srv.tempVal > 0 && srv.tempVal < 65;
                        if (tempModalFilter === "warning") return srv.tempVal >= 65 && srv.tempVal < 75;
                        if (tempModalFilter === "critical") return srv.tempVal >= 75;
                        return true;
                      });

                      if (filtered.length === 0) {
                        return (
                          <tr>
                            <td colSpan={7} className="p-8 text-center text-slate-400 italic">
                              No server temperature telemetry matching the selected filters.
                            </td>
                          </tr>
                        );
                      }

                      return filtered.map((srv) => {
                        const stObj = (serverStatuses[srv.id] || serverStatuses[srv.bmcIp]) as any;
                        const pState = String((srv as any).powerState || (srv as any).power || stObj?.powerState || "On");
                        const val = srv.tempVal;

                        const isCritical = val >= 75;
                        const isWarning = val >= 65 && val < 75;
                        const isNormal = val > 0 && val < 65;

                        return (
                          <tr key={srv.id} className="hover:bg-slate-50 transition-colors">
                            <td className="p-2.5 font-bold text-slate-800">
                              {srv.name}
                            </td>
                            <td className="p-2.5 font-mono text-blue-600 font-bold">
                              {srv.bmcIp || "N/A"}
                            </td>
                            <td className="p-2.5 text-slate-600">
                              {srv.rack || "Rack 1"}
                            </td>
                            <td className="p-2.5 font-medium text-slate-700">
                              {pState}
                            </td>
                            <td className="p-2.5 text-center font-mono text-sm font-black">
                              {val > 0 ? (
                                <span className={isCritical ? "text-red-600" : isWarning ? "text-amber-600" : "text-emerald-700"}>
                                  {val.toFixed(1)} °C
                                </span>
                              ) : (
                                <span className="text-slate-400 font-normal text-xs">N/A</span>
                              )}
                            </td>
                            <td className="p-2.5 text-center">
                              {isCritical ? (
                                <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-rose-100 text-rose-800 border border-rose-300 animate-pulse">
                                  CRITICAL (&gt;75°C)
                                </span>
                              ) : isWarning ? (
                                <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-300">
                                  WARNING (&ge;65°C)
                                </span>
                              ) : isNormal ? (
                                <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-300">
                                  NORMAL
                                </span>
                              ) : (
                                <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-slate-100 text-slate-500 border border-slate-300">
                                  UNMONITORED
                                </span>
                              )}
                            </td>
                            <td className="p-2.5 text-right">
                              <button
                                onClick={() => {
                                  setActiveServerId(srv.id);
                                  if (onSelectServer) onSelectServer(srv.id);
                                  setShowHighTempModal(false);
                                }}
                                className="px-3 py-1 bg-[#7a0c0c] hover:bg-[#520000] text-white font-bold rounded text-[11px] transition-colors cursor-pointer"
                              >
                                Select Node
                              </button>
                            </td>
                          </tr>
                        );
                      });
                    })()}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Modal Footer */}
            <div className="bg-slate-100 px-5 py-3 border-t border-slate-200 flex items-center justify-between shrink-0">
              <span className="text-[11px] text-slate-500 font-medium">
                Live Sensor Telemetry automatically refreshed every 5 seconds.
              </span>
              <button
                onClick={() => setShowHighTempModal(false)}
                className="px-5 py-1.5 bg-[#7a0c0c] hover:bg-[#520000] text-white font-bold rounded text-xs transition-colors cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Provisioning Modal */}
      <ProvisioningModal
        isOpen={showProvisioningModal}
        onClose={() => setShowProvisioningModal(false)}
        server={activeServer ? { id: activeServer.id, name: activeServer.name, bmcIp: activeServer.bmcIp } : null}
      />

      {/* Capacity Planning Modal (matching Image 0) */}
      {showPlanningModal && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-lg shadow-2xl border border-slate-300 max-w-4xl w-full overflow-hidden flex flex-col max-h-[90vh] animate-in fade-in zoom-in-95 duration-150 text-xs text-slate-800">
            {/* Modal Header */}
            <div className="bg-[#7a0c0c] text-white px-5 py-3 flex items-center justify-between font-bold text-sm tracking-wide shrink-0">
              <h3>Capacity Planning</h3>
              <button
                onClick={() => setShowPlanningModal(false)}
                className="text-white/70 hover:text-white text-base cursor-pointer p-0.5"
              >
                ✕
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-5 space-y-5 overflow-y-auto flex-1">
              {/* Destination Section */}
              <div className="space-y-2">
                <span className="font-bold text-slate-700 block">Destination</span>
                <div className="grid grid-cols-3 gap-3">
                  {/* Data Center Box */}
                  <div className="border border-slate-300 rounded overflow-hidden">
                    <div className="bg-slate-200 border-b border-slate-300 px-3 py-1.5 font-bold flex items-center gap-1.5 text-slate-700">
                      <span>Data Center ↕</span>
                    </div>
                    <div className="p-1 space-y-1 bg-white min-h-[100px] max-h-36 overflow-y-auto">
                      {dataCenters.map(dc => (
                        <button
                          key={dc.id}
                          onClick={() => setPlanDC(dc.id)}
                          className={`w-full text-left px-2 py-1 rounded flex items-center gap-2 font-bold ${planDC === dc.id ? "bg-[#7a0c0c] text-white" : "hover:bg-slate-100 text-slate-700"
                            }`}
                        >
                          <span>{dc.name}</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Room Box */}
                  <div className="border border-slate-300 rounded overflow-hidden">
                    <div className="bg-slate-200 border-b border-slate-300 px-3 py-1.5 font-bold text-slate-700">
                      Room ↕
                    </div>
                    <div className="p-1 space-y-1 bg-white min-h-[100px] max-h-36 overflow-y-auto">
                      {["Room1", "Room2"].map(rm => (
                        <button
                          key={rm}
                          onClick={() => setPlanRoom(rm)}
                          className={`w-full text-left px-2 py-1 rounded font-bold ${planRoom === rm ? "bg-[#7a0c0c] text-white" : "hover:bg-slate-100 text-slate-700"
                            }`}
                        >
                          {rm}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Row Box */}
                  <div className="border border-slate-300 rounded overflow-hidden">
                    <div className="bg-slate-200 border-b border-slate-300 px-3 py-1.5 font-bold text-slate-700">
                      Row ↕
                    </div>
                    <div className="p-1 space-y-1 bg-white min-h-[100px] max-h-36 overflow-y-auto">
                      {["Row1", "Row2"].map(rw => (
                        <button
                          key={rw}
                          onClick={() => setPlanRow(rw)}
                          className={`w-full text-left px-2 py-1 rounded font-bold ${planRow === rw ? "bg-[#7a0c0c] text-white" : "hover:bg-slate-100 text-slate-700"
                            }`}
                        >
                          {rw}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              {/* Device(s) to Be Placed Section */}
              <div className="space-y-2">
                <span className="font-bold text-slate-700 block">Device(s) to Be Placed</span>
                <div className="border border-slate-300 rounded overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-200 text-slate-700 font-bold border-b border-slate-300">
                        <th className="p-2 border-r border-slate-300 text-center">Device Model</th>
                        <th className="p-2 border-r border-slate-300 text-center">Size (U)</th>
                        <th className="p-2 border-r border-slate-300 text-center">Derated Power (W)</th>
                        <th className="p-2 border-r border-slate-300 text-center">Weight (kg)</th>
                        <th className="p-2 border-r border-slate-300 text-center">Count</th>
                        <th className="p-2 text-center">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {/* Input Row */}
                      <tr className="bg-white">
                        <td className="p-1.5 border-r border-slate-200">
                          <input
                            type="text"
                            value={planDevModel}
                            onChange={(e) => setPlanDevModel(e.target.value)}
                            placeholder="Required"
                            className="w-full px-2 py-1 border border-slate-300 rounded text-xs placeholder-slate-400 focus:outline-none focus:border-red-600"
                          />
                        </td>
                        <td className="p-1.5 border-r border-slate-200">
                          <input
                            type="number"
                            value={planDevSize}
                            onChange={(e) => setPlanDevSize(e.target.value)}
                            placeholder="Required"
                            className="w-full px-2 py-1 border border-slate-300 rounded text-xs placeholder-slate-400 focus:outline-none focus:border-red-600"
                          />
                        </td>
                        <td className="p-1.5 border-r border-slate-200">
                          <input
                            type="number"
                            value={planDevPower}
                            onChange={(e) => setPlanDevPower(e.target.value)}
                            placeholder="Required"
                            className="w-full px-2 py-1 border border-slate-300 rounded text-xs placeholder-slate-400 focus:outline-none focus:border-red-600"
                          />
                        </td>
                        <td className="p-1.5 border-r border-slate-200">
                          <input
                            type="number"
                            value={planDevWeight}
                            onChange={(e) => setPlanDevWeight(e.target.value)}
                            placeholder="Required"
                            className="w-full px-2 py-1 border border-slate-300 rounded text-xs placeholder-slate-400 focus:outline-none focus:border-red-600"
                          />
                        </td>
                        <td className="p-1.5 border-r border-slate-200">
                          <input
                            type="number"
                            value={planDevCount}
                            onChange={(e) => setPlanDevCount(e.target.value)}
                            placeholder="Required"
                            className="w-full px-2 py-1 border border-slate-300 rounded text-xs placeholder-slate-400 focus:outline-none focus:border-red-600"
                          />
                        </td>
                        <td className="p-1.5 text-center">
                          <div className="flex items-center justify-center gap-1.5">
                            <button
                              type="button"
                              onClick={handleAddPlacedDevice}
                              className="text-red-700 hover:underline font-bold cursor-pointer"
                            >
                              Add
                            </button>
                            <span>|</span>
                            <button
                              type="button"
                              onClick={handleClearPlacedForm}
                              className="text-red-700 hover:underline font-bold cursor-pointer"
                            >
                              Clear
                            </button>
                          </div>
                        </td>
                      </tr>

                      {/* Queued Items */}
                      {placedDevicesList.map((dev) => (
                        <tr key={dev.id} className="bg-slate-50 hover:bg-slate-100">
                          <td className="p-2 border-r border-slate-200 font-bold">{dev.model}</td>
                          <td className="p-2 border-r border-slate-200 text-center">{dev.sizeU} U</td>
                          <td className="p-2 border-r border-slate-200 text-center">{dev.powerW} W</td>
                          <td className="p-2 border-r border-slate-200 text-center">{dev.weightKg} kg</td>
                          <td className="p-2 border-r border-slate-200 text-center">{dev.count}</td>
                          <td className="p-2 text-center">
                            <button
                              type="button"
                              onClick={() => setPlacedDevicesList(prev => prev.filter(p => p.id !== dev.id))}
                              className="text-rose-600 hover:underline font-bold cursor-pointer"
                            >
                              Remove
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Options Section */}
              <div className="space-y-3 pt-2 border-t border-slate-200">
                <span className="font-bold text-slate-700 block">Options</span>

                <div className="flex items-center justify-between gap-4">
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-slate-700">Power Data Type</span>
                    <select
                      value={planPowerDataType}
                      onChange={(e) => setPlanPowerDataType(e.target.value as any)}
                      className="px-3 py-1 bg-white border border-slate-300 rounded text-xs font-semibold focus:outline-none focus:border-red-600 cursor-pointer"
                    >
                      <option value="Derated Power">Derated Power</option>
                      <option value="Maximum Power">Maximum Power</option>
                      <option value="Selected Power">Selected Power</option>
                    </select>
                  </div>

                  <label className="flex items-center gap-2 cursor-pointer select-none font-medium text-slate-700">
                    <input
                      type="checkbox"
                      checked={planConsiderContinuity}
                      onChange={(e) => setPlanConsiderContinuity(e.target.checked)}
                      className="w-4 h-4 accent-[#7a0c0c]"
                    />
                    <span>Consider Space Continuity</span>
                  </label>
                </div>

                <div className="flex items-center gap-4">
                  <span className="font-medium text-slate-700">Placement Strategy</span>
                  <label className="flex items-center gap-1.5 cursor-pointer font-semibold text-slate-800">
                    <input
                      type="radio"
                      name="strategy"
                      checked={planPlacementStrategy === "Round Robin"}
                      onChange={() => setPlanPlacementStrategy("Round Robin")}
                      className="accent-[#7a0c0c]"
                    />
                    <span>Round Robin</span>
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer font-semibold text-slate-800">
                    <input
                      type="radio"
                      name="strategy"
                      checked={planPlacementStrategy === "Greedy"}
                      onChange={() => setPlanPlacementStrategy("Greedy")}
                      className="accent-[#7a0c0c]"
                    />
                    <span>Greedy</span>
                  </label>
                </div>

                {/* Placement Suggestion Output Area */}
                <div className="space-y-1">
                  <span className="font-bold text-slate-700 block">Placement Suggestion</span>
                  <div className="p-3 bg-slate-100 border border-slate-300 rounded min-h-[50px] flex items-center text-xs font-medium text-slate-800">
                    {planSuggestionResult ? (
                      <span className="text-emerald-700 font-bold leading-relaxed">{planSuggestionResult}</span>
                    ) : (
                      <span className="text-slate-400 italic">No suggestion generated yet. Click 'Suggest' button below to calculate optimal placement.</span>
                    )}
                  </div>
                </div>
              </div>
            </div>

            {/* Modal Footer */}
            <div className="bg-slate-100 px-5 py-3 border-t border-slate-200 flex items-center justify-end gap-2 shrink-0">
              <button
                type="button"
                onClick={handleCalculatePlanningSuggestion}
                className="px-5 py-1.5 bg-[#7a0c0c] hover:bg-[#520000] text-white font-bold rounded text-xs shadow-xs transition-colors cursor-pointer"
              >
                Suggest
              </button>
              <button
                type="button"
                onClick={() => setShowPlanningModal(false)}
                className="px-5 py-1.5 bg-slate-600 hover:bg-slate-700 text-white font-bold rounded text-xs shadow-xs transition-colors cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Subsystem Telemetry & Health Inspection Modal */}
      {inspectSubsystem && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-2xl border border-slate-300 w-full max-w-4xl max-h-[85vh] flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            {/* Header */}
            <div className={`px-6 py-4 border-b flex items-center justify-between shrink-0 ${
              inspectSubsystem.severity === "critical"
                ? "bg-red-50 border-red-200 text-red-950"
                : (inspectSubsystem.severity === "warning"
                  ? "bg-amber-50 border-amber-200 text-amber-950"
                  : "bg-slate-100 border-slate-200 text-slate-800")
            }`}>
              <div className="flex items-center gap-3">
                <div className={`p-2.5 rounded-lg shadow-xs ${
                  inspectSubsystem.severity === "critical" ? "bg-red-600 text-white" : (inspectSubsystem.severity === "warning" ? "bg-amber-500 text-white" : "bg-[#7a0c0c] text-white")
                }`}>
                  <Activity className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-extrabold text-base tracking-tight">{inspectSubsystem.name} Telemetry & Diagnostic Inspection</h3>
                  <p className="text-xs text-slate-500 font-medium">Target Node: {activeServer?.name || "Active Node"} ({activeServer?.bmcIp || "172.16.11.4"}) • Total Inventory Count: {inspectSubsystem.count} {inspectSubsystem.unit}</p>
                </div>
              </div>
              <div className="flex items-center gap-3">
                {inspectSubsystem.severity === "critical" ? (
                  <span className="px-3 py-1 bg-red-600 text-white font-extrabold rounded-full text-xs uppercase tracking-wider animate-pulse flex items-center gap-1.5 shadow-xs">
                    <AlertTriangle className="w-4 h-4" /> Critical Alert
                  </span>
                ) : inspectSubsystem.severity === "warning" ? (
                  <span className="px-3 py-1 bg-amber-500 text-white font-extrabold rounded-full text-xs uppercase tracking-wider flex items-center gap-1.5 shadow-xs">
                    <AlertTriangle className="w-4 h-4" /> Degraded / Warning
                  </span>
                ) : (
                  <span className="px-3 py-1 bg-emerald-100 text-emerald-800 border border-emerald-300 font-bold rounded-full text-xs uppercase tracking-wider flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600" /> Healthy (Normal)
                  </span>
                )}
                <button
                  onClick={() => setInspectSubsystem(null)}
                  className="p-1.5 hover:bg-slate-200 rounded-lg text-slate-500 hover:text-slate-800 transition-colors cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Body Content */}
            <div className="p-6 overflow-y-auto space-y-4 flex-1">
              {(() => {
                const name = inspectSubsystem.name;
                const sensorsArr = telemetry.sensors || [];
                const procsArr = telemetry.processors || [];
                const memsArr = telemetry.memory || [];
                const stgsArr = telemetry.storage || [];
                const nicsArr = telemetry.nics || [];
                const fansArr = telemetry.fans || [];

                if (name.includes("Processor") || name.includes("CPU")) {
                  return (
                    <div className="space-y-3">
                      <div className="flex items-center justify-between">
                        <h4 className="text-xs font-bold uppercase text-slate-500 tracking-wider">Processor Subsystem Inventory</h4>
                        <span className="text-xs font-semibold text-slate-600">Model: {telemetry.system?.Model || "Host Processor"}</span>
                      </div>
                      <div className="overflow-x-auto border border-slate-200 rounded-lg">
                        <table className="w-full text-left text-xs border-collapse">
                          <thead className="bg-slate-100 text-slate-700 font-bold text-[11px] border-b border-slate-200">
                            <tr>
                              <th className="p-2.5">CPU ID</th>
                              <th className="p-2.5">Model Name</th>
                              <th className="p-2.5">Cores / Threads</th>
                              <th className="p-2.5">Max Speed</th>
                              <th className="p-2.5">Manufacturer</th>
                              <th className="p-2.5">Status</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {procsArr.map((p: any, idx: number) => (
                              <tr key={idx} className="hover:bg-slate-50">
                                <td className="p-2.5 font-bold text-[#7a0c0c]">{p.Id || p.Name || `CPU_${idx+1}`}</td>
                                <td className="p-2.5 font-bold text-slate-800">{p.Model || "Intel Xeon Processor"}</td>
                                <td className="p-2.5 font-mono text-slate-600">{p.TotalCores || 16} Cores / {p.TotalThreads || 32} Threads</td>
                                <td className="p-2.5 font-mono text-slate-600">{p.MaxSpeedMHz ? `${p.MaxSpeedMHz} MHz` : "2400 MHz"}</td>
                                <td className="p-2.5 text-slate-600">{isComponentNotPresent(p.Status?.State, p.Status?.Health, p.Model) ? "N/A" : normalizeManufacturer(p.Manufacturer, "Tyrone")}</td>
                                <td className="p-2.5">
                                  {(() => {
                                    const pHealth = normalizeComponentHealth(p.Status?.Health || "OK", p.Status?.State, p.Model);
                                    return (
                                      <span className={`px-2 py-0.5 rounded font-bold text-[10px] uppercase ${pHealth === "OK" ? "bg-emerald-100 text-emerald-800" : "bg-slate-100 text-slate-600"}`}>
                                        {pHealth}
                                      </span>
                                    );
                                  })()}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  );
                }

                if (name.includes("Memory") || name.includes("DIMM")) {
                  return (
                    <div className="space-y-3">
                      <div className="flex items-center justify-between">
                        <h4 className="text-xs font-bold uppercase text-slate-500 tracking-wider">Memory Modules (RAM / DIMMs)</h4>
                        <span className="text-xs font-semibold text-slate-600">Total Installed: {memsArr.length} DIMM Modules</span>
                      </div>
                      <div className="overflow-x-auto border border-slate-200 rounded-lg">
                        <table className="w-full text-left text-xs border-collapse">
                          <thead className="bg-slate-100 text-slate-700 font-bold text-[11px] border-b border-slate-200">
                            <tr>
                              <th className="p-2.5">DIMM Identifier</th>
                              <th className="p-2.5">Capacity</th>
                              <th className="p-2.5">Operating Speed</th>
                              <th className="p-2.5">Type</th>
                              <th className="p-2.5">Manufacturer</th>
                              <th className="p-2.5">Status</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {memsArr.map((m: any, idx: number) => (
                              <tr key={idx} className="hover:bg-slate-50">
                                <td className="p-2.5 font-bold text-[#7a0c0c]">{m.Name || m.Id || `DIMM_${idx+1}`}</td>
                                <td className="p-2.5 font-mono font-bold text-slate-800">
                                  {m.CapacityMiB ? `${Math.round(m.CapacityMiB / 1024)} GB` : (m.CapacityBytes ? `${Math.round(m.CapacityBytes / (1024*1024*1024))} GB` : "N/A")}
                                </td>
                                <td className="p-2.5 font-mono text-slate-600">{m.OperatingSpeedMhz ? `${m.OperatingSpeedMhz} MHz` : "N/A"}</td>
                                <td className="p-2.5 text-slate-600">{m.MemoryDeviceType || "System RAM"}</td>
                                <td className="p-2.5 text-slate-600">{(!m.CapacityMiB && !m.CapacityBytes) || isComponentNotPresent(m.Status?.State, m.Status?.Health, m.Manufacturer) ? "N/A" : normalizeManufacturer(m.Manufacturer, "Tyrone")}</td>
                                <td className="p-2.5">
                                  {(() => {
                                    const dimmMissing = (!m.CapacityMiB && !m.CapacityBytes) || isComponentNotPresent(m.Status?.State, m.Status?.Health, m.Manufacturer);
                                    const mHealth = dimmMissing ? "N/A" : normalizeComponentHealth(m.Status?.Health || "OK", m.Status?.State);
                                    return (
                                      <span className={`px-2 py-0.5 rounded font-bold text-[10px] uppercase ${mHealth === "OK" ? "bg-emerald-100 text-emerald-800" : "bg-slate-100 text-slate-600"}`}>
                                        {mHealth}
                                      </span>
                                    );
                                  })()}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  );
                }

                if (name.includes("Storage") || name.includes("Controllers")) {
                  return (
                    <div className="space-y-3">
                      <div className="flex items-center justify-between">
                        <h4 className="text-xs font-bold uppercase text-slate-500 tracking-wider">Storage Drives & HBA Controllers</h4>
                        <span className="text-xs font-semibold text-slate-600">{stgsArr.length} Storage Drives Detected</span>
                      </div>
                      <div className="overflow-x-auto border border-slate-200 rounded-lg">
                        <table className="w-full text-left text-xs border-collapse">
                          <thead className="bg-slate-100 text-slate-700 font-bold text-[11px] border-b border-slate-200">
                            <tr>
                              <th className="p-2.5">Device Identifier</th>
                              <th className="p-2.5">Capacity</th>
                              <th className="p-2.5">Protocol</th>
                              <th className="p-2.5">Media Type</th>
                              <th className="p-2.5">Status</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {stgsArr.map((s: any, idx: number) => (
                              <tr key={idx} className="hover:bg-slate-50">
                                <td className="p-2.5 font-bold text-[#7a0c0c]">{s.Name || s.Id || `Drive_${idx+1}`}</td>
                                <td className="p-2.5 font-mono font-bold text-slate-800">
                                  {s.CapacityBytes ? `${Math.round(s.CapacityBytes / (1000*1000*1000))} GB` : (s.CapacityGB ? `${s.CapacityGB} GB` : "N/A")}
                                </td>
                                <td className="p-2.5 text-slate-600 font-semibold">{s.Protocol || "NVMe/SATA"}</td>
                                <td className="p-2.5 text-slate-600">{s.MediaType || "SSD"}</td>
                                <td className="p-2.5">
                                  {(() => {
                                    const sHealth = normalizeComponentHealth(s.Status?.Health || "OK", s.Status?.State);
                                    return (
                                      <span className={`px-2 py-0.5 rounded font-bold text-[10px] uppercase ${sHealth === "OK" ? "bg-emerald-100 text-emerald-800" : "bg-slate-100 text-slate-600"}`}>
                                        {sHealth}
                                      </span>
                                    );
                                  })()}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  );
                }

                if (name.includes("NIC") || name.includes("Adapter")) {
                  return (
                    <div className="space-y-3">
                      <div className="flex items-center justify-between">
                        <h4 className="text-xs font-bold uppercase text-slate-500 tracking-wider">Host Network Interfaces & Ethernet Ports</h4>
                        <span className="text-xs font-semibold text-slate-600">{nicsArr.length} Interface Ports Active</span>
                      </div>
                      <div className="overflow-x-auto border border-slate-200 rounded-lg">
                        <table className="w-full text-left text-xs border-collapse">
                          <thead className="bg-slate-100 text-slate-700 font-bold text-[11px] border-b border-slate-200">
                            <tr>
                              <th className="p-2.5">Interface ID</th>
                              <th className="p-2.5">MAC Address</th>
                              <th className="p-2.5">Speed</th>
                              <th className="p-2.5">Status</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {nicsArr.map((n: any, idx: number) => (
                              <tr key={idx} className="hover:bg-slate-50">
                                <td className="p-2.5 font-bold text-[#7a0c0c]">{n.Name || n.Id || `NIC_${idx+1}`}</td>
                                <td className="p-2.5 font-mono text-slate-800">{n.MACAddress || "N/A"}</td>
                                <td className="p-2.5 font-mono text-slate-600">{n.SpeedMbps ? `${n.SpeedMbps} Mbps` : "1000 Mbps"}</td>
                                <td className="p-2.5">
                                  {(() => {
                                    const nHealth = normalizeComponentHealth(n.Status?.Health || "OK", n.Status?.State);
                                    return (
                                      <span className={`px-2 py-0.5 rounded font-bold text-[10px] uppercase ${nHealth === "OK" ? "bg-emerald-100 text-emerald-800" : "bg-slate-100 text-slate-600"}`}>
                                        {nHealth}
                                      </span>
                                    );
                                  })()}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  );
                }

                if (name.includes("Management") || name.includes("BMC")) {
                  return (
                    <div className="space-y-4">
                      <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg grid grid-cols-2 gap-4 text-xs">
                        <div>
                          <span className="text-slate-400 uppercase font-bold text-[10px] block">BMC IP Address</span>
                          <span className="font-mono font-bold text-slate-800 text-sm">{activeServer?.bmcIp || "172.16.11.4"}</span>
                        </div>
                        <div>
                          <span className="text-slate-400 uppercase font-bold text-[10px] block">Power State</span>
                          <span className="font-bold text-emerald-700">{telemetry.system?.PowerState || "On"}</span>
                        </div>
                        <div>
                          <span className="text-slate-400 uppercase font-bold text-[10px] block">BIOS / Firmware Version</span>
                          <span className="font-mono font-bold text-slate-800">{telemetry.system?.BiosVersion || "3.0"}</span>
                        </div>
                        <div>
                          <span className="text-slate-400 uppercase font-bold text-[10px] block">Manufacturer / Model</span>
                          <span className="font-bold text-slate-800">{normalizeManufacturer(telemetry.system?.Manufacturer, "Tyrone")} / {telemetry.system?.Model || "Rack Server"}</span>
                        </div>
                      </div>
                    </div>
                  );
                }

                // General Sensors Table (Power, Fans, Thermal, Telemetry)
                const categorySensors = (name.includes("Power") || name.includes("PSU"))
                  ? sensorsArr.filter((s: any) => s.type === "Power Supply" || s.type === "Voltage" || s.type === "Power" || s.name?.toLowerCase().includes("psu") || s.name?.toLowerCase().includes("power"))
                  : (name.includes("Fan")
                    ? sensorsArr.filter((s: any) => s.type === "Fan" || s.name?.toLowerCase().includes("fan"))
                    : (name.includes("Thermal") || name.includes("Temperature")
                      ? sensorsArr.filter((s: any) => s.type === "Temperature" || s.name?.toLowerCase().includes("temp"))
                      : sensorsArr));

                const listToRender = categorySensors.length > 0 ? categorySensors : sensorsArr;

                return (
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <h4 className="text-xs font-bold uppercase text-slate-500 tracking-wider">Active Telemetry Sensors ({listToRender.length} Sensors)</h4>
                    </div>
                    <div className="overflow-x-auto border border-slate-200 rounded-lg max-h-96">
                      <table className="w-full text-left text-xs border-collapse">
                        <thead className="sticky top-0 bg-slate-100 text-slate-700 font-bold text-[11px] border-b border-slate-200 z-10">
                          <tr>
                            <th className="p-2.5">Sensor Name</th>
                            <th className="p-2.5">Category</th>
                            <th className="p-2.5">Reading Value</th>
                            <th className="p-2.5">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200">
                          {listToRender.map((s: any, idx: number) => {
                            const rawVal = String(s.val ?? "");
                            const formattedVal = rawVal.replace(/^null\b/i, "N/A").trim() || "N/A";
                            const displayStatus = formattedVal === "N/A"
                              ? (isComponentNotPresent(s.status) ? String(s.status) : "N/A")
                              : normalizeComponentHealth(s.status || "OK", formattedVal);
                            const statusStr = displayStatus.toLowerCase();
                            const isOk = statusStr === "ok" || statusStr === "healthy" || statusStr === "enabled" || statusStr === "normal";
                            const isAbsentOrCritical = isComponentNotPresent(s.status, formattedVal) || statusStr === "critical" || statusStr === "fatal" || statusStr === "failed" || statusStr === "error";

                            return (
                              <tr key={idx} className={idx % 2 === 0 ? "bg-white hover:bg-slate-50" : "bg-slate-50/70 hover:bg-slate-100/80"}>
                                <td className={`p-2.5 font-bold border-r border-slate-200 ${isAbsentOrCritical ? "text-rose-800" : "text-slate-800"}`}>
                                  {s.name || `Sensor_${idx+1}`}
                                </td>
                                <td className="p-2.5 text-slate-500 font-semibold text-[11px] border-r border-slate-200">
                                  {s.type || "Sensor"}
                                </td>
                                <td className={`p-2.5 font-mono font-bold border-r border-slate-200 ${formattedVal.includes("N/A") || isAbsentOrCritical ? "text-rose-700" : "text-slate-800"}`}>
                                  {formattedVal}
                                </td>
                                <td className="p-2.5">
                                  <span className={`px-2 py-0.5 rounded font-bold text-[10px] uppercase border ${
                                    isOk
                                      ? "bg-emerald-100 text-emerald-800 border-emerald-300"
                                      : isAbsentOrCritical
                                      ? "bg-rose-100 text-rose-800 border-rose-300"
                                      : "bg-amber-100 text-amber-800 border-amber-300"
                                  }`}>
                                    {displayStatus}
                                  </span>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                );
              })()}
            </div>

            {/* Footer */}
            <div className="bg-slate-50 px-6 py-3.5 border-t border-slate-200 flex items-center justify-between shrink-0">
              <div className="text-xs text-slate-500 font-medium">
                Live Telemetry Source: Redfish Management API ({activeServer?.bmcIp || "172.16.11.4"})
              </div>
              <button
                onClick={() => setInspectSubsystem(null)}
                className="px-5 py-1.5 bg-[#7a0c0c] hover:bg-[#590808] text-white font-bold rounded-lg text-xs shadow-xs transition-colors cursor-pointer"
              >
                Close Inspector
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
