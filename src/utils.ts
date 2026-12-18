/**
 * Formats server uptime in seconds into a human-readable days and hours string.
 * e.g. 90000 -> "1d 1h", 3600 -> "0d 1h", 0 -> "0d 0h"
 */
export function formatUptime(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds || 0));
  const days = Math.floor(s / 86400);
  const hours = Math.floor((s % 86400) / 3600);
  return `${days}d ${hours}h`;
}

export interface ParsedSelEvent {
  isStructuredSel: boolean;
  title: string;
  eventType: string;
  sensorType: string;
  direction: string;
  sensorNumber: string;
  recordId: string;
  timestamp: string;
  severity: "Critical" | "Warning" | "OK";
  summary: string;
}

/**
 * Parses raw IPMI SEL key-value event strings (e.g. "Event_Data_1 : 167, Sensor_Type : Critical Interrupt, ...")
 * into structured, human-readable fields while passing normal messages through unchanged.
 */
export function parseSelEventMessage(
  rawMessage: string,
  fallbackTimestamp: string = "",
  fallbackSeverity: string = "OK"
): ParsedSelEvent {
  const raw = String(rawMessage || "").trim();
  const cleanTs = (ts: string) =>
    ts ? ts.trim().replace("T", " ").replace(/([+-]\d{2}:\d{2}|Z)$/, "").slice(0, 19) : "";

  const normalizeSev = (s: string): "Critical" | "Warning" | "OK" => {
    const low = String(s || "").toLowerCase();
    if (low.includes("crit") || low.includes("fatal") || low.includes("high") || low.includes("error")) return "Critical";
    if (low.includes("warn") || low.includes("minor") || low.includes("degrad")) return "Warning";
    return "OK";
  };

  let baseSeverity = normalizeSev(fallbackSeverity);
  const fallbackTsClean = cleanTs(fallbackTimestamp);

  const isIpmiSelDump = /(Sensor_Type|Event_Type|Event_Dir|Record_ID|Record_Type|Generator_ID)\s*:/i.test(raw);
  if (!isIpmiSelDump) {
    return {
      isStructuredSel: false,
      title: raw || "System Event Log Entry",
      eventType: "",
      sensorType: "",
      direction: "",
      sensorNumber: "",
      recordId: "",
      timestamp: fallbackTsClean,
      severity: baseSeverity,
      summary: raw || "System Event Log Entry",
    };
  }

  const fields: Record<string, string> = {};
  for (const part of raw.split(",")) {
    const colonIdx = part.indexOf(":");
    if (colonIdx === -1) continue;
    const key = part.slice(0, colonIdx).trim();
    const val = part.slice(colonIdx + 1).trim();
    if (key && val) {
      fields[key.toLowerCase()] = val;
    }
  }

  const sensorType = fields["sensor_type"] || "";
  const eventType = fields["event_type"] || "";
  const sensorName = fields["sensor_name"] || fields["sensor"] || "";
  const sensorNumber = fields["sensor_number"] || "";
  const recordId = fields["record_id"] || "";
  const rawDir = fields["event_dir"] || "";
  const direction = rawDir
    ? rawDir.replace(/\s*event$/i, "").trim()
    : "";
  const embeddedTs = cleanTs(fields["timestamp"] || "");

  // Prefer embedded IPMI SEL timestamp when available (BMC Created clock often defaults to 2022-01-01)
  const effectiveTs = embeddedTs && (!fallbackTsClean || fallbackTsClean.startsWith("2022-01-01") || fallbackTsClean.startsWith("1970-"))
    ? embeddedTs
    : (embeddedTs || fallbackTsClean);

  const titleParts = [sensorName || sensorType, eventType].filter(
    (v, i, arr) => Boolean(v) && arr.findIndex(x => x.toLowerCase() === v.toLowerCase()) === i
  );
  const title = titleParts.join(" — ") || raw;

  if (baseSeverity === "OK" && !/deassert/i.test(direction)) {
    const text = `${sensorType} ${eventType}`.toLowerCase();
    if (/uncorrectable|fatal|fail|fault|lost|short|overtemp|trip|intrusion/.test(text)) {
      baseSeverity = "Critical";
    } else if (/correctable|warn|threshold|degrad|critical interrupt/.test(text)) {
      baseSeverity = "Warning";
    }
  } else if (/deassert/i.test(direction)) {
    baseSeverity = "OK";
  }

  const metaParts = [
    direction,
    sensorNumber ? `Sensor #${sensorNumber}` : "",
    recordId ? `Record #${recordId}` : "",
  ].filter(Boolean);

  const summary = metaParts.length > 0 ? `${title} (${metaParts.join(" · ")})` : title;

  return {
    isStructuredSel: true,
    title,
    eventType,
    sensorType,
    direction,
    sensorNumber,
    recordId,
    timestamp: effectiveTs,
    severity: baseSeverity,
    summary,
  };
}

const MISSING_OR_NOT_PRESENT_RE = /^(not\s*present|not\s*installed|absent|unpopulated|empty|no\s*dimm|unavailableoffline|disabled|none|n\/a|na|null|undefined|-)$/i;
const COMPONENT_ABSENT_RE = /^(not\s*present|not\s*installed|absent|unpopulated|empty|no\s*dimm|unavailableoffline)$/i;

/** Returns true when any value/status signal indicates a slot or component is missing/not present. */
export function isComponentNotPresent(...values: unknown[]): boolean {
  return values.some((v) => {
    if (v === null || v === undefined) return false;
    const s = String(v).trim();
    return s !== "" && COMPONENT_ABSENT_RE.test(s);
  });
}

/** Normalizes any populated manufacturer string to "Tyrone"; preserves fallback ("Tyrone" or "N/A") when missing/not-present. */
export function normalizeManufacturer(mfr?: unknown, emptyFallback: string = "Tyrone"): string {
  const s = String(mfr ?? "").trim();
  if (!s || MISSING_OR_NOT_PRESENT_RE.test(s)) return emptyFallback;
  return "Tyrone";
}

/** Returns "N/A" whenever a component/slot/reading is Not Present or Absent instead of falsely reporting "OK". */
export function normalizeComponentHealth(rawHealth?: unknown, ...presenceSignals: unknown[]): string {
  if (isComponentNotPresent(...presenceSignals)) return "N/A";
  const h = String(rawHealth ?? "").trim();
  if (!h || isComponentNotPresent(h) || MISSING_OR_NOT_PRESENT_RE.test(h)) return "N/A";
  return h;
}
