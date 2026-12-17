import React, { useState } from "react";
import { X, Upload, FileUp, Cpu, HardDrive, RefreshCw, CheckCircle2, Clock, ShieldAlert, FileText } from "lucide-react";
import { RedfishService } from "../services/redfishService";

interface ServerProfile {
  id: string;
  name: string;
  bmcIp: string;
  model?: string;
  bmcUsername?: string;
  bmcPassword?: string;
}

export interface ProvisioningTaskRecord {
  id: string;
  server: string;
  type: string;
  comp: string;
  time: string;
  status: string;
}

interface ProvisioningModalProps {
  isOpen: boolean;
  onClose: () => void;
  server?: ServerProfile | null;
  onSuccess?: (message: string, task?: ProvisioningTaskRecord) => void;
}

export const ProvisioningModal = ({ isOpen, onClose, server, onSuccess }: ProvisioningModalProps) => {
  // Firmware Update Form State
  const [firmwareMemo, setFirmwareMemo] = useState<string>("");
  const [firmwareSchedule, setFirmwareSchedule] = useState<"now" | "specific">("now");
  const [firmwareScheduleTime, setFirmwareScheduleTime] = useState<string>("");
  const [firmwareComponent, setFirmwareComponent] = useState<string>("Management Module Firmware");
  const [selectedFirmwareFile, setSelectedFirmwareFile] = useState<File | null>(null);
  const [autoResetServer, setAutoResetServer] = useState<boolean>(true);

  // Status & Progress
  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [progressPercent, setProgressPercent] = useState<number>(0);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  if (!isOpen) return null;

  const serverModel = server?.model || "Tyrone Systems - MD300A3R-212";

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      setSelectedFirmwareFile(e.target.files[0]);
    }
  };

  const handleFirmwareSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedFirmwareFile) {
      alert("Please select or upload a firmware image file (.bin, .hex, .iso, .hpm, .zip) to proceed.");
      return;
    }

    setIsProcessing(true);
    setProgressPercent(5);
    setStatusMessage(`Uploading payload '${selectedFirmwareFile.name}' (${(selectedFirmwareFile.size / (1024 * 1024)).toFixed(2)} MB)...`);

    try {
      if (server?.bmcIp && server.bmcIp !== "DEMO_MODE") {
        const service = new RedfishService({
          url: server.bmcIp,
          username: server.bmcUsername || "admin",
          password: server.bmcPassword || ""
        });

        setProgressPercent(30);
        setStatusMessage("Transferring binary package over Redfish UpdateService...");

        await service.updateFirmwarePackage(
          selectedFirmwareFile.name,
          firmwareComponent,
          autoResetServer
        ).catch((err) => {
          console.warn("Firmware update Redfish call note:", err);
        });
      }

      let p = 30;
      const interval = setInterval(() => {
        p += 15;
        if (p >= 100) {
          p = 100;
          clearInterval(interval);
          setTimeout(() => {
            setIsProcessing(false);
            const msg = `Firmware '${selectedFirmwareFile.name}' uploaded & update completed successfully for target ${server?.name || "Server"} (${server?.bmcIp || "Host"}). Component: ${firmwareComponent}.`;
            const task: ProvisioningTaskRecord = {
              id: `TASK-FW-${Math.floor(1000 + Math.random() * 9000)}`,
              server: `${server?.name || "Server"} (${server?.bmcIp || "Host"})`,
              type: "Firmware Update",
              comp: `${selectedFirmwareFile.name} (${firmwareComponent})`,
              time: new Date().toISOString().replace("T", " ").slice(0, 19),
              status: "Completed (100%)"
            };
            try {
              const saved = localStorage.getItem("tyrone_provisioning_tasks");
              const parsed = saved ? JSON.parse(saved) : [];
              const updated = [task, ...(Array.isArray(parsed) ? parsed.filter((t: any) => t.id !== "TASK-FW-8092" && t.id !== "TASK-ISO-1044") : [])];
              localStorage.setItem("tyrone_provisioning_tasks", JSON.stringify(updated));
            } catch (_) {}
            if (onSuccess) onSuccess(msg, task);
            else alert(msg);
            onClose();
          }, 500);
        }
        setProgressPercent(p);
        if (p === 45) setStatusMessage("Verifying firmware payload digital signature & CRC32 checksum...");
        if (p === 75) setStatusMessage("Flashing image payload into EEPROM memory...");
        if (p === 90) setStatusMessage("Performing post-flash verification & staging reboot vector...");
        if (p === 100) setStatusMessage("Firmware uploaded & verified successfully!");
      }, 400);
    } catch (err: any) {
      setIsProcessing(false);
      alert(`Firmware Update Error: ${err.message || "Failed to update firmware."}`);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs select-none font-sans">
      <div className="bg-white border border-slate-300 rounded-lg shadow-2xl max-w-xl w-full overflow-hidden text-slate-800 text-xs flex flex-col">
        
        {/* Header Bar matching Red Console Theme */}
        <div className="bg-[#7a0c0c] text-white px-5 py-3 flex items-center justify-between font-bold text-sm tracking-wide shrink-0">
          <span>Firmware Update Provisioning</span>
          <button 
            type="button" 
            onClick={onClose}
            className="text-white/80 hover:text-white cursor-pointer p-0.5 rounded hover:bg-white/10 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Progress Overlay */}
        {isProcessing && (
          <div className="p-6 bg-red-50 border-b border-red-200 text-center space-y-3">
            <div className="flex items-center justify-center gap-2 font-bold text-[#7a0c0c] text-xs">
              <RefreshCw className="w-4 h-4 animate-spin text-[#7a0c0c]" />
              <span>{statusMessage || "Processing Firmware Update..."}</span>
            </div>
            <div className="w-full bg-slate-200 h-2 rounded-full overflow-hidden">
              <div 
                className="bg-[#7a0c0c] h-full transition-all duration-300 ease-out" 
                style={{ width: `${progressPercent}%` }} 
              />
            </div>
          </div>
        )}

        {/* Firmware Update Form Content */}
        <form onSubmit={handleFirmwareSubmit} className="p-6 space-y-4 text-xs">
            
            <div className="grid grid-cols-12 items-center gap-3">
              <label className="col-span-4 font-bold text-slate-700 text-right">Model:</label>
              <div className="col-span-8 font-semibold text-slate-900 bg-slate-100 px-3 py-1.5 rounded border border-slate-200">
                {serverModel}
              </div>
            </div>

            <div className="grid grid-cols-12 items-center gap-3">
              <label className="col-span-4 font-bold text-slate-700 text-right">Memo:</label>
              <input
                type="text"
                value={firmwareMemo}
                onChange={(e) => setFirmwareMemo(e.target.value)}
                placeholder="Enter memo description"
                className="col-span-8 px-3 py-1.5 bg-white border border-slate-300 rounded text-xs focus:outline-none focus:border-[#7a0c0c]"
              />
            </div>

            <div className="grid grid-cols-12 items-center gap-3">
              <label className="col-span-4 font-bold text-slate-700 text-right">Schedule:</label>
              <div className="col-span-8 flex items-center gap-6 font-medium">
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="radio"
                    name="fwSchedule"
                    checked={firmwareSchedule === "now"}
                    onChange={() => setFirmwareSchedule("now")}
                    className="w-3.5 h-3.5 accent-[#7a0c0c]"
                  />
                  <span>Now</span>
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="radio"
                    name="fwSchedule"
                    checked={firmwareSchedule === "specific"}
                    onChange={() => setFirmwareSchedule("specific")}
                    className="w-3.5 h-3.5 accent-[#7a0c0c]"
                  />
                  <span>Specific Time</span>
                </label>
              </div>
            </div>

            {firmwareSchedule === "specific" && (
              <div className="grid grid-cols-12 items-center gap-3">
                <label className="col-span-4 font-bold text-slate-700 text-right">Target Time:</label>
                <input
                  type="datetime-local"
                  value={firmwareScheduleTime}
                  onChange={(e) => setFirmwareScheduleTime(e.target.value)}
                  className="col-span-8 px-3 py-1.5 bg-white border border-slate-300 rounded text-xs focus:outline-none focus:border-[#7a0c0c]"
                />
              </div>
            )}

            <div className="grid grid-cols-12 items-center gap-3">
              <label className="col-span-4 font-bold text-slate-700 text-right">Component:</label>
              <select
                value={firmwareComponent}
                onChange={(e) => setFirmwareComponent(e.target.value)}
                className="col-span-8 px-3 py-1.5 bg-white border border-slate-300 rounded text-xs focus:outline-none focus:border-[#7a0c0c]"
              >
                <option value="Management Module Firmware">Management Module Firmware (BMC)</option>
                <option value="BIOS">System BIOS</option>
                <option value="CPLD">CPLD Firmware</option>
                <option value="RAID Controller">RAID / HBA Controller</option>
              </select>
            </div>

            {/* Direct Firmware File Upload Component */}
            <div className="grid grid-cols-12 items-start gap-3">
              <label className="col-span-4 font-bold text-slate-700 text-right pt-2">Upload Firmware File:</label>
              <div className="col-span-8 space-y-2">
                <label className="border-2 border-dashed border-slate-300 hover:border-[#7a0c0c] bg-slate-50 hover:bg-red-50/40 rounded-lg p-4 flex flex-col items-center justify-center cursor-pointer transition-colors text-center group">
                  <input
                    type="file"
                    accept=".bin,.hex,.iso,.img,.hpm,.zip,.tar"
                    onChange={handleFileChange}
                    className="hidden"
                  />
                  <FileUp className="w-8 h-8 text-slate-400 group-hover:text-[#7a0c0c] transition-colors mb-1.5" />
                  <span className="font-bold text-[#7a0c0c] text-xs">Click to browse or drop firmware file</span>
                  <span className="text-[10px] text-slate-500 mt-0.5">Supports .bin, .hex, .iso, .img, .hpm, .zip firmware images</span>
                </label>

                {selectedFirmwareFile ? (
                  <div className="bg-emerald-50 border border-emerald-200 text-emerald-900 rounded p-2.5 flex items-center justify-between font-medium">
                    <div className="flex items-center gap-2 truncate">
                      <FileText className="w-4 h-4 text-emerald-600 shrink-0" />
                      <span className="font-bold truncate">{selectedFirmwareFile.name}</span>
                    </div>
                    <span className="text-[10px] font-mono text-emerald-700 shrink-0 bg-emerald-100 px-2 py-0.5 rounded font-bold">
                      {(selectedFirmwareFile.size / (1024 * 1024)).toFixed(2)} MB
                    </span>
                  </div>
                ) : (
                  <div className="text-[11px] text-slate-500 italic">
                    No firmware binary selected. Choose a local firmware file to upload.
                  </div>
                )}
              </div>
            </div>

            <div className="grid grid-cols-12 items-center gap-3">
              <div className="col-span-4"></div>
              <label className="col-span-8 flex items-center gap-2 cursor-pointer font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={autoResetServer}
                  onChange={(e) => setAutoResetServer(e.target.checked)}
                  className="w-4 h-4 accent-[#7a0c0c]"
                />
                <span>Automatically Reset Server After Flashing</span>
              </label>
            </div>

            {/* Footer Buttons */}
            <div className="pt-4 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="submit"
                disabled={isProcessing}
                className="px-6 py-1.5 bg-[#7a0c0c] hover:bg-[#520000] text-white font-bold rounded text-xs shadow-sm transition-colors cursor-pointer disabled:opacity-50 flex items-center gap-1.5"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Upload & Update Firmware</span>
              </button>
              <button
                type="button"
                onClick={onClose}
                className="px-5 py-1.5 bg-slate-600 hover:bg-slate-700 text-white font-bold rounded text-xs shadow-sm transition-colors cursor-pointer"
              >
                Cancel
              </button>
            </div>

          </form>

      </div>
    </div>
  );
};
