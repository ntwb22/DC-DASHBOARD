export interface LicenseData {
  serialKey: string;
  edition: "Standard" | "Enterprise" | "Datacenter";
  status: "Active" | "Expired" | "Grace Period" | "Invalid";
  expirationDate: string;
  maxNodes: number;
  company: string;
  email: string;
  macAddress: string;
  features: string[];
  issuedDate: string;
  signature: string;
}

const EDITION_SPEC: Record<
  LicenseData["edition"],
  { maxNodes: number; features: string[]; expirationDate: string }
> = {
  Standard: {
    maxNodes: 10,
    expirationDate: "2027-12-31",
    features: [
      "Up to 10 Server Nodes",
      "Redfish Telemetry & Health Monitoring",
      "Thermal & Power Monitoring",
      "Real-Time Alerts & Email Notifications"
    ]
  },
  Enterprise: {
    maxNodes: 20,
    expirationDate: "2028-12-31",
    features: [
      "Up to 20 Server Nodes",
      "Full Redfish Hardware & Controller Inventory",
      "Hierarchy View & Rack Mapping",
      "Firmware Update & BMC Password Management",
      "Real-Time Hardware Events & Email Alerts"
    ]
  },
  Datacenter: {
    maxNodes: 30,
    expirationDate: "2030-12-31",
    features: [
      "Up to 30 Server Nodes",
      "Multi-Group Fleet Management",
      "Bulk Firmware Update & Provisioning",
      "Reliability & Fleet Reporting",
      "24/7 Dedicated SLA"
    ]
  }
};

const DEFAULT_ENTERPRISE_LICENSE: LicenseData = {
  serialKey: "TYR-CORE-ENT-2026-9902",
  edition: "Enterprise",
  status: "Active",
  expirationDate: EDITION_SPEC.Enterprise.expirationDate,
  maxNodes: EDITION_SPEC.Enterprise.maxNodes,
  company: "Netweb Technologies India Ltd.",
  email: "admin@netwebindia.com",
  macAddress: "00:15:5D:8A:12:34",
  features: EDITION_SPEC.Enterprise.features,
  issuedDate: "2026-01-01",
  signature: "SHA256:a9f87c6e5d4b3a2f10987654321fedcba9876543210"
};

const STORAGE_KEY = "tyrone_tcm_license";

export const licenseService = {
  getLicense(): LicenseData {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as LicenseData;
        const spec = EDITION_SPEC[parsed?.edition] || EDITION_SPEC.Enterprise;
        return {
          ...parsed,
          maxNodes: spec.maxNodes,
          features: spec.features
        };
      }
    } catch (err) {
      console.warn("Failed to load license from storage, using default", err);
    }
    return DEFAULT_ENTERPRISE_LICENSE;
  },

  saveLicense(license: LicenseData): void {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(license));
      window.dispatchEvent(new CustomEvent("tcm-license-updated", { detail: license }));
    } catch (err) {
      console.error("Failed to save license data", err);
    }
  },

  validateKey(keyString: string): { valid: boolean; data?: Partial<LicenseData>; message: string } {
    const trimmed = keyString.trim().toUpperCase();
    
    if (!trimmed || trimmed.length < 10) {
      return { valid: false, message: "Invalid key format. License keys must follow format TYR-CORE-XXXX-XXXX-XXXX or TYR-TCM-XXXX-XXXX-XXXX." };
    }

    let edition: LicenseData["edition"] | null = null;
    if (trimmed.includes("DC") || trimmed.includes("DATACENTER")) {
      edition = "Datacenter";
    } else if (trimmed.includes("STD") || trimmed.includes("STANDARD")) {
      edition = "Standard";
    } else if (trimmed.includes("ENT") || trimmed.includes("ENTERPRISE") || trimmed.startsWith("TYR-CORE") || trimmed.startsWith("TYR-TCM")) {
      edition = "Enterprise";
    }

    if (edition) {
      const spec = EDITION_SPEC[edition];
      return {
        valid: true,
        data: {
          serialKey: trimmed,
          edition,
          status: "Active",
          maxNodes: spec.maxNodes,
          expirationDate: spec.expirationDate,
          features: spec.features
        },
        message: `${edition} Edition License key validated successfully.`
      };
    }

    return { valid: false, message: "Unrecognized license key signature or expired key." };
  },

  applyKey(keyString: string): { success: boolean; message: string; license?: LicenseData } {
    const check = this.validateKey(keyString);
    if (!check.valid || !check.data) {
      return { success: false, message: check.message };
    }

    const current = this.getLicense();
    const updated: LicenseData = {
      ...current,
      ...check.data,
      serialKey: check.data.serialKey || keyString.trim().toUpperCase(),
      status: "Active",
      issuedDate: new Date().toISOString().split("T")[0]
    };

    this.saveLicense(updated);
    return { success: true, message: check.message, license: updated };
  },

  resetToDefault(): LicenseData {
    this.saveLicense(DEFAULT_ENTERPRISE_LICENSE);
    return DEFAULT_ENTERPRISE_LICENSE;
  },

  canAddNodes(currentServerCount: number): { allowed: boolean; max: number; current: number } {
    const lic = this.getLicense();
    if (lic.status === "Expired" || lic.status === "Invalid") {
      return { allowed: false, max: lic.maxNodes, current: currentServerCount };
    }
    return {
      allowed: currentServerCount < lic.maxNodes,
      max: lic.maxNodes,
      current: currentServerCount
    };
  },

  generateLicenseRequestFile(company: string, email: string, nodes: number): void {
    const payload = {
      product: "Tyrone Core Console",
      version: "6.2.0.bc154458",
      hardwareMac: "00:15:5D:8A:12:34",
      requestedNodes: nodes,
      company: company || "Netweb Customer",
      contactEmail: email || "admin@example.com",
      timestamp: new Date().toISOString(),
      challengeHash: btoa(`${company}:${email}:${nodes}:${Date.now()}`)
    };

    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `Tyrone_Core_Console_License_Request_${Date.now()}.req`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }
};
