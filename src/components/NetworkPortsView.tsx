import React, { useState, useEffect, useCallback } from "react";
import {
  Network,
  Globe,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  Search,
  Server,
  Save
} from "lucide-react";
import { RedfishService } from "../services/redfishService";

interface ServerItem {
  id: string;
  name: string;
  bmcIp: string;
  bmcUsername?: string;
  bmcPassword?: string;
  category?: "SM" | "AS";
  vendor?: string;
}

interface NetworkPortsViewProps {
  servers: ServerItem[];
  isReadOnlyUser?: boolean;
}

type NetSubTab = "tcp" | "udp" | "ip" | "ssdp" | "lldp";

interface PortToggleRow {
  key: string;
  label: string;
  protocol: "TCP" | "UDP";
  defaultPort: number;
  enabled: boolean;
  port: string;
  presentOnBmc: boolean;
  readOnlyToggle?: boolean;
}

export const NetworkPortsView: React.FC<NetworkPortsViewProps> = ({ servers, isReadOnlyUser = false }) => {
  const [selectedServerId, setSelectedServerId] = useState<string>("");
  const [subTab, setSubTab] = useState<NetSubTab>("tcp");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const [mgrUri, setMgrUri] = useState("/redfish/v1/Managers/1");
  const [rawNetProto, setRawNetProto] = useState<any>(null);
  const [ethList, setEthList] = useState<any[]>([]);
  const [selectedEthUri, setSelectedEthUri] = useState<string>("");

  // TCP & UDP port rows backed by Redfish ManagerNetworkProtocol
  const [portRows, setPortRows] = useState<PortToggleRow[]>([
    { key: "KVMIP", label: "IKVM Server Port", protocol: "TCP", defaultPort: 5900, enabled: true, port: "5900", presentOnBmc: false },
    { key: "SSH", label: "SSH Port", protocol: "TCP", defaultPort: 22, enabled: true, port: "22", presentOnBmc: false },
    { key: "HTTP", label: "Web Port", protocol: "TCP", defaultPort: 80, enabled: true, port: "80", presentOnBmc: false },
    { key: "HTTPS", label: "Web SSL Port", protocol: "TCP", defaultPort: 443, enabled: true, port: "443", presentOnBmc: true, readOnlyToggle: true },
    { key: "VirtualMedia", label: "Virtual Media Port", protocol: "TCP", defaultPort: 623, enabled: true, port: "623", presentOnBmc: false },
    { key: "IPMI", label: "IPMI LAN Port", protocol: "UDP", defaultPort: 623, enabled: true, port: "623", presentOnBmc: false },
    { key: "SNMP", label: "SNMP Port", protocol: "UDP", defaultPort: 161, enabled: false, port: "161", presentOnBmc: false }
  ]);

  // IPv4 / IPv6 Interface State
  const [ipv4Enabled, setIpv4Enabled] = useState(true);
  const [ipv4Dhcp, setIpv4Dhcp] = useState(true);
  const [ipv4Address, setIpv4Address] = useState("");
  const [ipv4Mask, setIpv4Mask] = useState("255.255.255.0");
  const [ipv4Gateway, setIpv4Gateway] = useState("");

  const [ipv6Enabled, setIpv6Enabled] = useState(true);
  const [ipv6Mode, setIpv6Mode] = useState<"Stateless" | "Stateful" | "Enabled" | "Disabled">("Stateless");
  const [ipv6AutoConfig, setIpv6AutoConfig] = useState(false);
  const [ipv6Addresses, setIpv6Addresses] = useState<any[]>([]);

  // SSDP State
  const [ssdpEnabled, setSsdpEnabled] = useState(true);
  const [ssdpPort, setSsdpPort] = useState("1900");
  const [ssdpTtl, setSsdpTtl] = useState("2");
  const [ssdpInterval, setSsdpInterval] = useState("600");

  // LLDP State
  const [lldpSupported, setLldpSupported] = useState(false);
  const [lldpEnabled, setLldpEnabled] = useState(false);
  const [lldpTxInterval, setLldpTxInterval] = useState("30");
  const [lldpHoldTime, setLldpHoldTime] = useState("120");

  useEffect(() => {
    if (servers.length > 0 && (!selectedServerId || !servers.some((s) => s.id === selectedServerId))) {
      setSelectedServerId(servers[0].id);
    }
  }, [servers, selectedServerId]);

  const activeServer = servers.find((s) => s.id === selectedServerId) || servers[0] || null;

  const createService = useCallback((srv: ServerItem) => {
    return new RedfishService({
      url: srv.bmcIp.startsWith("http") ? srv.bmcIp : `https://${srv.bmcIp}`,
      username: srv.bmcUsername || "",
      password: srv.bmcPassword || "",
      category: srv.category || (srv.vendor as any) || "SM"
    });
  }, []);

  const populateEthFields = useCallback((eth: any) => {
    if (!eth) return;
    setSelectedEthUri(eth["@odata.id"] || "");

    const v4List = Array.isArray(eth.IPv4Addresses) ? eth.IPv4Addresses : [];
    const primaryV4 = v4List[0] || (Array.isArray(eth.IPv4StaticAddresses) ? eth.IPv4StaticAddresses[0] : null);
    const hasDhcpV4 = eth.DHCPv4?.DHCPEnabled;
    const ifaceOn = eth.InterfaceEnabled !== false;

    setIpv4Enabled(ifaceOn && (Boolean(hasDhcpV4) || Boolean(primaryV4?.Address)));
    setIpv4Dhcp(hasDhcpV4 !== undefined ? Boolean(hasDhcpV4) : primaryV4?.AddressOrigin !== "Static");
    setIpv4Address(primaryV4?.Address || "");
    setIpv4Mask(primaryV4?.SubnetMask || "255.255.255.0");
    setIpv4Gateway(primaryV4?.Gateway || "");

    const v6ModeRaw = eth.DHCPv6?.OperatingMode || "Disabled";
    const v6Auto = Boolean(eth.StatelessAddressAutoConfig?.IPv6AutoConfigEnabled);
    const v6List = Array.isArray(eth.IPv6Addresses) ? eth.IPv6Addresses : [];
    setIpv6Addresses(v6List);
    setIpv6Mode(v6ModeRaw);
    setIpv6AutoConfig(v6Auto);
    setIpv6Enabled(v6ModeRaw !== "Disabled" || v6Auto || v6List.length > 0);
  }, []);

  const fetchNetworkConfig = useCallback(async () => {
    if (!activeServer?.bmcIp) return;
    setLoading(true);
    setStatusMsg(null);

    try {
      const service = createService(activeServer);
      const resolvedMgr = await service.resolveManagerId().catch(() => "/redfish/v1/Managers/1");
      setMgrUri(resolvedMgr);

      const [netProto, eths] = await Promise.all([
        service.proxyRequest(`${resolvedMgr}/NetworkProtocol`).catch(() => null),
        service.getEthernetInterfaces().catch(() => [])
      ]);

      setRawNetProto(netProto);

      if (netProto && typeof netProto === "object") {
        setPortRows((prev) =>
          prev.map((row) => {
            const section = netProto[row.key];
            if (section && typeof section === "object") {
              return {
                ...row,
                presentOnBmc: true,
                enabled: section.ProtocolEnabled !== undefined ? Boolean(section.ProtocolEnabled) : row.enabled,
                port: section.Port !== undefined && section.Port !== null ? String(section.Port) : String(row.defaultPort)
              };
            }
            return { ...row, presentOnBmc: false };
          })
        );

        if (netProto.SSDP) {
          setSsdpEnabled(Boolean(netProto.SSDP.ProtocolEnabled));
          setSsdpPort(String(netProto.SSDP.Port ?? 1900));
          if (netProto.SSDP.NotifyTTL !== undefined) setSsdpTtl(String(netProto.SSDP.NotifyTTL));
          if (netProto.SSDP.NotifyMulticastIntervalSeconds !== undefined) {
            setSsdpInterval(String(netProto.SSDP.NotifyMulticastIntervalSeconds));
          }
        }

        if (netProto.LLDP && typeof netProto.LLDP === "object") {
          setLldpSupported(true);
          setLldpEnabled(Boolean(netProto.LLDP.ProtocolEnabled));
          if (netProto.LLDP.TransmitIntervalSeconds !== undefined) setLldpTxInterval(String(netProto.LLDP.TransmitIntervalSeconds));
          if (netProto.LLDP.HoldTimeSeconds !== undefined) setLldpHoldTime(String(netProto.LLDP.HoldTimeSeconds));
        } else {
          setLldpSupported(false);
        }
      }

      // Filter to manager interfaces (prefer active IPv4 matching bmcIp, never picking disabled bond0 first)
      const mgrEths = Array.isArray(eths)
        ? eths.filter((e: any) => String(e?.["@odata.id"] || "").includes("/Managers/"))
        : [];
      const candidates = mgrEths.length > 0 ? mgrEths : (Array.isArray(eths) ? eths : []);
      setEthList(candidates);

      if (candidates.length > 0) {
        const preferred =
          candidates.find((e: any) =>
            Array.isArray(e.IPv4Addresses) && e.IPv4Addresses.some((a: any) => a?.Address === activeServer.bmcIp)
          ) ||
          candidates.find((e: any) => e.InterfaceEnabled !== false && (Array.isArray(e.IPv4Addresses) && e.IPv4Addresses.length > 0)) ||
          candidates[0];
        populateEthFields(preferred);
      }
    } catch (err: any) {
      setStatusMsg({ ok: false, text: `Failed to fetch network config from ${activeServer.bmcIp}: ${err?.message || err}` });
    } finally {
      setLoading(false);
    }
  }, [activeServer, createService, populateEthFields]);

  useEffect(() => {
    fetchNetworkConfig();
  }, [fetchNetworkConfig]);

  const handleSaveProtocolPorts = async (protocolFilter: "TCP" | "UDP") => {
    if (isReadOnlyUser || !activeServer) return;
    setSaving(true);
    setStatusMsg(null);
    try {
      const service = createService(activeServer);
      const payload: Record<string, any> = {};

      portRows
        .filter((r) => r.protocol === protocolFilter && r.presentOnBmc)
        .forEach((r) => {
          const parsedPort = parseInt(r.port, 10);
          const entry: Record<string, any> = {};
          if (!r.readOnlyToggle) entry.ProtocolEnabled = r.enabled;
          if (Number.isFinite(parsedPort) && parsedPort > 0 && parsedPort <= 65535) {
            entry.Port = parsedPort;
          }
          payload[r.key] = entry;
        });

      if (Object.keys(payload).length === 0) {
        setStatusMsg({ ok: false, text: `No writable ${protocolFilter} ports exposed by ${activeServer.bmcIp} NetworkProtocol.` });
        setSaving(false);
        return;
      }

      await service.proxyRequest(`${mgrUri}/NetworkProtocol`, "PATCH", payload);
      setStatusMsg({ ok: true, text: `${protocolFilter} port settings updated on ${activeServer.bmcIp} (${mgrUri}/NetworkProtocol).` });
      await fetchNetworkConfig();
    } catch (err: any) {
      setStatusMsg({ ok: false, text: `BMC rejected ${protocolFilter} update: ${err?.message || err}` });
    } finally {
      setSaving(false);
    }
  };

  const handleSaveIpConfig = async () => {
    if (isReadOnlyUser || !activeServer || !selectedEthUri) return;
    setSaving(true);
    setStatusMsg(null);
    try {
      const service = createService(activeServer);
      const payload: Record<string, any> = {};

      if (!ipv4Enabled) {
        payload.DHCPv4 = { DHCPEnabled: false };
      } else if (ipv4Dhcp) {
        payload.DHCPv4 = { DHCPEnabled: true };
      } else if (ipv4Address.trim()) {
        payload.DHCPv4 = { DHCPEnabled: false };
        payload.IPv4StaticAddresses = [
          {
            Address: ipv4Address.trim(),
            SubnetMask: ipv4Mask.trim() || "255.255.255.0",
            ...(ipv4Gateway.trim() ? { Gateway: ipv4Gateway.trim() } : {})
          }
        ];
      }

      payload.DHCPv6 = {
        OperatingMode: ipv6Enabled ? (ipv6Mode === "Disabled" ? "Stateless" : ipv6Mode) : "Disabled"
      };
      payload.StatelessAddressAutoConfig = {
        IPv6AutoConfigEnabled: ipv6Enabled ? ipv6AutoConfig : false
      };

      await service.proxyRequest(selectedEthUri, "PATCH", payload);
      setStatusMsg({ ok: true, text: `IPv4 / IPv6 configuration applied on ${selectedEthUri}.` });
      await fetchNetworkConfig();
    } catch (err: any) {
      setStatusMsg({ ok: false, text: `BMC rejected IPv4/IPv6 update: ${err?.message || err}` });
    } finally {
      setSaving(false);
    }
  };

  const handleSaveSsdp = async () => {
    if (isReadOnlyUser || !activeServer) return;
    setSaving(true);
    setStatusMsg(null);
    try {
      const service = createService(activeServer);
      const ssdpPayload: Record<string, any> = {
        ProtocolEnabled: ssdpEnabled,
        Port: parseInt(ssdpPort, 10) || 1900
      };
      if (rawNetProto?.SSDP?.NotifyTTL !== undefined) {
        ssdpPayload.NotifyTTL = parseInt(ssdpTtl, 10) || 2;
      }
      if (rawNetProto?.SSDP?.NotifyMulticastIntervalSeconds !== undefined) {
        ssdpPayload.NotifyMulticastIntervalSeconds = parseInt(ssdpInterval, 10) || 600;
      }
      await service.proxyRequest(`${mgrUri}/NetworkProtocol`, "PATCH", { SSDP: ssdpPayload });
      setStatusMsg({ ok: true, text: `SSDP turned ${ssdpEnabled ? "ON" : "OFF"} on ${activeServer.bmcIp}.` });
      await fetchNetworkConfig();
    } catch (err: any) {
      setStatusMsg({ ok: false, text: `BMC rejected SSDP update: ${err?.message || err}` });
    } finally {
      setSaving(false);
    }
  };

  const handleSaveLldp = async () => {
    if (isReadOnlyUser || !activeServer) return;
    setSaving(true);
    setStatusMsg(null);
    try {
      const service = createService(activeServer);
      const payload: Record<string, any> = {
        LLDP: {
          ProtocolEnabled: lldpEnabled
        }
      };
      await service.proxyRequest(`${mgrUri}/NetworkProtocol`, "PATCH", payload);
      setStatusMsg({ ok: true, text: `LLDP turned ${lldpEnabled ? "ON" : "OFF"} on ${activeServer.bmcIp}.` });
      await fetchNetworkConfig();
    } catch (err: any) {
      setStatusMsg({
        ok: false,
        text: `BMC (${activeServer.bmcIp}) does not expose a writable Redfish LLDP property on ${mgrUri}/NetworkProtocol: ${err?.message || err}`
      });
    } finally {
      setSaving(false);
    }
  };

  const updatePortRow = (key: string, patch: Partial<PortToggleRow>) => {
    if (isReadOnlyUser) return;
    setPortRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  };

  const renderPortGroup = (protocol: "TCP" | "UDP") => {
    const rows = portRows.filter((r) => r.protocol === protocol);
    return (
      <div className="space-y-6 max-w-2xl">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold text-slate-700">{protocol} Ports</h3>
          {!isReadOnlyUser && (
            <button
              type="button"
              disabled={saving || loading}
              onClick={() => handleSaveProtocolPorts(protocol)}
              className="px-4 py-1.5 bg-[#7a0c0c] hover:bg-[#520000] disabled:opacity-50 text-white font-bold rounded text-xs cursor-pointer flex items-center gap-1.5 shadow-xs"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{saving ? "Saving..." : `Save ${protocol} Ports`}</span>
            </button>
          )}
        </div>

        <div className="space-y-5">
          {rows.map((row) => (
            <div key={row.key} className="grid grid-cols-12 items-center gap-4">
              <div className="col-span-5 text-xs font-medium text-slate-600">
                {row.label} <span className="text-rose-500">*</span>
              </div>

              <div className="col-span-3 flex items-center">
                <button
                  type="button"
                  disabled={isReadOnlyUser || Boolean(row.readOnlyToggle)}
                  onClick={() => updatePortRow(row.key, { enabled: !row.enabled })}
                  className={`w-10 h-5 rounded-full p-0.5 transition-colors ${
                    row.enabled ? "bg-emerald-600" : "bg-slate-300"
                  } ${isReadOnlyUser || row.readOnlyToggle ? "opacity-60 cursor-not-allowed" : "cursor-pointer"}`}
                  title={row.readOnlyToggle ? "Web SSL remains enabled for Redfish" : `Toggle ${row.label}`}
                  aria-label={`Toggle ${row.label}`}
                >
                  <div
                    className={`bg-white w-4 h-4 rounded-full shadow-xs transform transition-transform ${
                      row.enabled ? "translate-x-5" : "translate-x-0"
                    }`}
                  />
                </button>
              </div>

              <div className="col-span-4">
                <input
                  type="number"
                  value={row.port}
                  disabled={isReadOnlyUser || !row.enabled}
                  onChange={(e) => updatePortRow(row.key, { port: e.target.value })}
                  className={`w-full max-w-[180px] px-3 py-1.5 rounded border text-xs font-sans focus:outline-none focus:border-blue-500 ${
                    row.enabled && !isReadOnlyUser
                      ? "bg-white border-slate-300 text-slate-800"
                      : "bg-slate-200 border-slate-300 text-slate-600 cursor-not-allowed"
                  }`}
                />
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  };

  return (
    <div className="flex-1 flex flex-col h-full bg-[#f4f6f8] overflow-hidden select-none text-xs">
      {/* Header */}
      <div className="bg-white border-b border-slate-200 px-6 py-4 shrink-0 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg bg-[#7a0c0c] text-white flex items-center justify-center shadow-sm">
              <Globe className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-lg font-bold text-slate-800 tracking-tight">Network & Port Configuration</h1>
              <p className="text-xs text-slate-500">
                Manage TCP ports, UDP ports, IPv4/IPv6 addressing, SSDP, and LLDP directly via Redfish BMC endpoints.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className="flex items-center gap-2 bg-slate-50 border border-slate-200 rounded px-2.5 py-1.5">
              <Server className="w-3.5 h-3.5 text-[#7a0c0c]" />
              <select
                value={selectedServerId}
                onChange={(e) => setSelectedServerId(e.target.value)}
                className="bg-transparent font-mono font-bold text-xs text-slate-800 focus:outline-none cursor-pointer"
              >
                {servers.length === 0 ? (
                  <option value="">No servers registered</option>
                ) : (
                  servers.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name || s.bmcIp} ({s.bmcIp})
                    </option>
                  ))
                )}
              </select>
            </div>

            <button
              type="button"
              onClick={fetchNetworkConfig}
              disabled={loading || !activeServer}
              className="px-3.5 py-1.5 bg-[#7a0c0c] hover:bg-[#520000] disabled:opacity-50 text-white font-bold rounded text-xs cursor-pointer flex items-center gap-1.5"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {/* Sub-Tabs */}
        <div className="mt-4 pt-3 border-t border-slate-100 flex flex-wrap items-center gap-1.5">
          {[
            { id: "tcp" as const, label: "TCP Ports" },
            { id: "udp" as const, label: "UDP Ports" },
            { id: "ip" as const, label: "IPv4 & IPv6" },
            { id: "ssdp" as const, label: "SSDP" },
            { id: "lldp" as const, label: "LLDP" }
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`px-4 py-1.5 rounded font-bold text-xs cursor-pointer transition-colors border ${
                subTab === t.id
                  ? "bg-[#7a0c0c] text-white border-[#7a0c0c]"
                  : "bg-white text-slate-700 border-slate-200 hover:bg-slate-100"
              }`}
            >
              {t.label}
            </button>
          ))}

          {activeServer && (
            <span className="ml-auto font-mono text-[11px] text-slate-500">
              Endpoint: {mgrUri}/NetworkProtocol
            </span>
          )}
        </div>
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto p-6 space-y-4">
        {statusMsg && (
          <div
            className={`p-3 rounded border flex items-center gap-2 font-medium ${
              statusMsg.ok
                ? "bg-emerald-50 border-emerald-200 text-emerald-800"
                : "bg-rose-50 border-rose-200 text-rose-800"
            }`}
          >
            {statusMsg.ok ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertCircle className="w-4 h-4 shrink-0" />}
            <span>{statusMsg.text}</span>
          </div>
        )}

        {!activeServer ? (
          <div className="bg-white border border-slate-200 rounded-lg p-12 text-center text-slate-500">
            Add a server in Devices to configure its network ports, IPv4/IPv6, SSDP, and LLDP settings.
          </div>
        ) : (
          <div className="bg-white border border-slate-200 rounded-lg p-6 shadow-xs">
            {subTab === "tcp" && renderPortGroup("TCP")}
            {subTab === "udp" && renderPortGroup("UDP")}

            {subTab === "ip" && (
              <div className="space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
                  <div>
                    <h3 className="text-sm font-bold text-slate-800">IPv4 & IPv6 Interface Configuration</h3>
                    <p className="text-xs text-slate-500">
                      Turn IPv4 / IPv6 stacks On or Off and manage DHCP/static addressing on {activeServer.bmcIp}.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {ethList.length > 0 && (
                      <select
                        value={selectedEthUri}
                        onChange={(e) => {
                          const found = ethList.find((x) => x["@odata.id"] === e.target.value);
                          if (found) populateEthFields(found);
                        }}
                        className="px-2.5 py-1.5 bg-slate-50 border border-slate-300 rounded font-mono text-xs text-slate-800"
                      >
                        {ethList.map((e) => (
                          <option key={e["@odata.id"]} value={e["@odata.id"]}>
                            {e.Id || e.Name} ({e.InterfaceEnabled === false ? "Disabled" : "Enabled"})
                          </option>
                        ))}
                      </select>
                    )}
                    {!isReadOnlyUser && (
                      <button
                        type="button"
                        disabled={saving || loading || !selectedEthUri}
                        onClick={handleSaveIpConfig}
                        className="px-4 py-2 bg-[#7a0c0c] hover:bg-[#520000] disabled:opacity-50 text-white font-bold rounded text-xs cursor-pointer flex items-center gap-1.5"
                      >
                        <Save className="w-3.5 h-3.5" />
                        <span>{saving ? "Saving..." : "Apply IPv4 & IPv6"}</span>
                      </button>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  {/* IPv4 */}
                  <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-4">
                    <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                      <div>
                        <span className="font-bold text-slate-800 text-xs block">IPv4 Protocol</span>
                        <span className="text-[10px] text-slate-500 font-mono">{selectedEthUri || "No interface"}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setIpv4Enabled(!ipv4Enabled)}
                        className={`w-10 h-5 rounded-full p-0.5 transition-colors cursor-pointer ${
                          ipv4Enabled ? "bg-emerald-600" : "bg-slate-300"
                        }`}
                      >
                        <div className={`bg-white w-4 h-4 rounded-full shadow-xs transform transition-transform ${ipv4Enabled ? "translate-x-5" : "translate-x-0"}`} />
                      </button>
                    </div>

                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-slate-700">Enable DHCPv4</span>
                      <input
                        type="checkbox"
                        checked={ipv4Dhcp}
                        disabled={!ipv4Enabled}
                        onChange={(e) => setIpv4Dhcp(e.target.checked)}
                        className="w-4 h-4 accent-[#7a0c0c] cursor-pointer"
                      />
                    </div>

                    <div className="space-y-2.5">
                      <div>
                        <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">IPv4 Address</label>
                        <input
                          type="text"
                          value={ipv4Address}
                          disabled={!ipv4Enabled || ipv4Dhcp}
                          onChange={(e) => setIpv4Address(e.target.value)}
                          className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded font-mono text-xs disabled:bg-slate-100"
                        />
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Subnet Mask</label>
                          <input
                            type="text"
                            value={ipv4Mask}
                            disabled={!ipv4Enabled || ipv4Dhcp}
                            onChange={(e) => setIpv4Mask(e.target.value)}
                            className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded font-mono text-xs disabled:bg-slate-100"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Gateway</label>
                          <input
                            type="text"
                            value={ipv4Gateway}
                            disabled={!ipv4Enabled || ipv4Dhcp}
                            onChange={(e) => setIpv4Gateway(e.target.value)}
                            className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded font-mono text-xs disabled:bg-slate-100"
                          />
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* IPv6 */}
                  <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-4">
                    <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                      <div>
                        <span className="font-bold text-slate-800 text-xs block">IPv6 Protocol</span>
                        <span className="text-[10px] text-slate-500">Status: {ipv6Enabled ? "ON" : "OFF (Disabled)"}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setIpv6Enabled(!ipv6Enabled)}
                        className={`w-10 h-5 rounded-full p-0.5 transition-colors cursor-pointer ${
                          ipv6Enabled ? "bg-emerald-600" : "bg-slate-300"
                        }`}
                      >
                        <div className={`bg-white w-4 h-4 rounded-full shadow-xs transform transition-transform ${ipv6Enabled ? "translate-x-5" : "translate-x-0"}`} />
                      </button>
                    </div>

                    <div>
                      <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">DHCPv6 Operating Mode</label>
                      <select
                        value={ipv6Enabled ? ipv6Mode : "Disabled"}
                        disabled={!ipv6Enabled}
                        onChange={(e) => setIpv6Mode(e.target.value as any)}
                        className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded text-xs disabled:bg-slate-100"
                      >
                        <option value="Stateless">Stateless</option>
                        <option value="Stateful">Stateful</option>
                        <option value="Enabled">Enabled</option>
                        <option value="Disabled">Disabled</option>
                      </select>
                    </div>

                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-slate-700">IPv6 Stateless AutoConfig (SLAAC)</span>
                      <input
                        type="checkbox"
                        checked={ipv6AutoConfig}
                        disabled={!ipv6Enabled}
                        onChange={(e) => setIpv6AutoConfig(e.target.checked)}
                        className="w-4 h-4 accent-[#7a0c0c] cursor-pointer"
                      />
                    </div>

                    <div className="border-t border-slate-200 pt-2">
                      <span className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Assigned IPv6 Addresses</span>
                      {ipv6Addresses.length > 0 ? (
                        <div className="space-y-1 font-mono text-[11px] text-slate-700">
                          {ipv6Addresses.map((addr, idx) => (
                            <div key={idx} className="bg-white px-2 py-1 rounded border border-slate-200 truncate">
                              {addr.Address || "::"} /{addr.PrefixLength ?? 64} ({addr.AddressOrigin || "Auto"})
                            </div>
                          ))}
                        </div>
                      ) : (
                        <span className="text-[11px] text-slate-400 italic">No active IPv6 addresses reported.</span>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {subTab === "ssdp" && (
              <div className="space-y-5">
                <div className="flex items-center justify-between border-b border-slate-200 pb-3">
                  <div className="flex items-center gap-2">
                    <Search className="w-4 h-4 text-[#7a0c0c]" />
                    <div>
                      <h3 className="text-sm font-bold text-slate-800">Simple Service Discovery Protocol (SSDP)</h3>
                      <p className="text-xs text-slate-500">Turn SSDP multicast discovery On or Off on {activeServer.bmcIp}.</p>
                    </div>
                  </div>
                  {!isReadOnlyUser && (
                    <button
                      type="button"
                      disabled={saving || loading}
                      onClick={handleSaveSsdp}
                      className="px-4 py-2 bg-[#7a0c0c] hover:bg-[#520000] disabled:opacity-50 text-white font-bold rounded text-xs cursor-pointer flex items-center gap-1.5"
                    >
                      <Save className="w-3.5 h-3.5" />
                      <span>{saving ? "Saving..." : "Apply SSDP"}</span>
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg flex items-center justify-between">
                    <div>
                      <span className="font-bold text-slate-800 text-xs block">Enable SSDP Protocol (UDP)</span>
                      <span className="text-[11px] text-slate-500">Status: {ssdpEnabled ? "ON" : "OFF"}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSsdpEnabled(!ssdpEnabled)}
                      className={`w-10 h-5 rounded-full p-0.5 transition-colors cursor-pointer ${
                        ssdpEnabled ? "bg-emerald-600" : "bg-slate-300"
                      }`}
                    >
                      <div className={`bg-white w-4 h-4 rounded-full shadow-xs transform transition-transform ${ssdpEnabled ? "translate-x-5" : "translate-x-0"}`} />
                    </button>
                  </div>

                  <div className="grid grid-cols-3 gap-3 p-4 bg-slate-50 border border-slate-200 rounded-lg">
                    <div>
                      <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">UDP Port</label>
                      <input
                        type="number"
                        value={ssdpPort}
                        disabled={!ssdpEnabled}
                        onChange={(e) => setSsdpPort(e.target.value)}
                        className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded font-mono text-xs disabled:bg-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">TTL Hops</label>
                      <input
                        type="number"
                        value={ssdpTtl}
                        disabled={!ssdpEnabled}
                        onChange={(e) => setSsdpTtl(e.target.value)}
                        className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded font-mono text-xs disabled:bg-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Interval (s)</label>
                      <input
                        type="number"
                        value={ssdpInterval}
                        disabled={!ssdpEnabled}
                        onChange={(e) => setSsdpInterval(e.target.value)}
                        className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded font-mono text-xs disabled:bg-slate-100"
                      />
                    </div>
                  </div>
                </div>
              </div>
            )}

            {subTab === "lldp" && (
              <div className="space-y-5">
                <div className="flex items-center justify-between border-b border-slate-200 pb-3">
                  <div className="flex items-center gap-2">
                    <Network className="w-4 h-4 text-[#7a0c0c]" />
                    <div>
                      <h3 className="text-sm font-bold text-slate-800">Link Layer Discovery Protocol (LLDP)</h3>
                      <p className="text-xs text-slate-500">
                        Manage LLDP advertisement state on {activeServer.bmcIp} ({lldpSupported ? "Exposed by BMC" : "Not reported in BMC NetworkProtocol"}).
                      </p>
                    </div>
                  </div>
                  {!isReadOnlyUser && (
                    <button
                      type="button"
                      disabled={saving || loading}
                      onClick={handleSaveLldp}
                      className="px-4 py-2 bg-[#7a0c0c] hover:bg-[#520000] disabled:opacity-50 text-white font-bold rounded text-xs cursor-pointer flex items-center gap-1.5"
                    >
                      <Save className="w-3.5 h-3.5" />
                      <span>{saving ? "Saving..." : "Apply LLDP"}</span>
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg flex items-center justify-between">
                    <div>
                      <span className="font-bold text-slate-800 text-xs block">Enable LLDP Protocol</span>
                      <span className="text-[11px] text-slate-500">Status: {lldpEnabled ? "ON" : "OFF"}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setLldpEnabled(!lldpEnabled)}
                      className={`w-10 h-5 rounded-full p-0.5 transition-colors cursor-pointer ${
                        lldpEnabled ? "bg-emerald-600" : "bg-slate-300"
                      }`}
                    >
                      <div className={`bg-white w-4 h-4 rounded-full shadow-xs transform transition-transform ${lldpEnabled ? "translate-x-5" : "translate-x-0"}`} />
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-3 p-4 bg-slate-50 border border-slate-200 rounded-lg">
                    <div>
                      <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Transmit Interval (sec)</label>
                      <input
                        type="number"
                        value={lldpTxInterval}
                        disabled={!lldpEnabled}
                        onChange={(e) => setLldpTxInterval(e.target.value)}
                        className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded font-mono text-xs disabled:bg-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Hold Time (sec)</label>
                      <input
                        type="number"
                        value={lldpHoldTime}
                        disabled={!lldpEnabled}
                        onChange={(e) => setLldpHoldTime(e.target.value)}
                        className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded font-mono text-xs disabled:bg-slate-100"
                      />
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
