import React, { useState } from "react";
import { X, BookOpen, Server, Activity, Shield, Layers, Cpu, Search } from "lucide-react";

export interface UserGuideModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export function UserGuideModal({ isOpen, onClose }: UserGuideModalProps) {
  const [activeSection, setActiveSection] = useState("overview");
  const [searchTerm, setSearchTerm] = useState("");

  if (!isOpen) return null;

  const sections = [
    { id: "overview", label: "Dashboard Overview", icon: BookOpen },
    { id: "servers", label: "Server Management", icon: Server },
    { id: "telemetry", label: "Redfish Telemetry", icon: Activity },
    { id: "hierarchy", label: "3D Rack Hierarchy", icon: Layers },
    { id: "aiops", label: "AIOps Anomaly Engine", icon: Cpu },
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm">
      <div className="bg-white rounded-xl shadow-2xl w-full max-w-4xl max-h-[85vh] flex flex-col overflow-hidden">
        {/* Modal Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
          <div className="flex items-center gap-2">
            <BookOpen className="w-5 h-5 text-indigo-600" />
            <h2 className="text-lg font-bold text-slate-900">User Guide</h2>
          </div>
          <button
            onClick={onClose}
            className="text-slate-400 hover:text-slate-600 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="flex flex-1 overflow-hidden">
          {/* Sidebar Navigation */}
          <div className="w-64 border-r border-slate-200 bg-slate-50 p-4 space-y-1">
            {sections.map((section) => {
              const Icon = section.icon;
              return (
                <button
                  key={section.id}
                  onClick={() => setActiveSection(section.id)}
                  className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium transition-colors ${activeSection === section.id
                      ? "bg-indigo-50 text-indigo-600"
                      : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                    }`}
                >
                  <Icon className="w-4 h-4" />
                  {section.label}
                </button>
              );
            })}
          </div>

          {/* Content Area */}
          <div className="flex-1 p-6 overflow-y-auto">
            {activeSection === "overview" && (
              <div>
                <h3 className="text-sm font-bold text-slate-900 border-b border-slate-300 pb-1 mb-3">
                  1. Dashboard Overview
                </h3>
                <p className="text-slate-700 mb-2">
                  Welcome to the Tyrone Dashboard. Get a centralized view of your infrastructure metrics, system status, and active alerts.
                </p>
              </div>
            )}

            {activeSection === "servers" && (
              <div>
                <h3 className="text-sm font-bold text-slate-900 border-b border-slate-300 pb-1 mb-3">
                  2. Server Management
                </h3>
                <p className="text-slate-700 mb-2">
                  Monitor health statuses, power controls, and inventory details across all managed bare-metal servers.
                </p>
              </div>
            )}

            {activeSection === "telemetry" && (
              <div>
                <h3 className="text-sm font-bold text-slate-900 border-b border-slate-300 pb-1 mb-3">
                  3. Redfish Telemetry
                </h3>
                <p className="text-slate-700 mb-2">
                  Track real-time hardware sensor metrics, temperature curves, fan speeds, and voltage inputs using out-of-band Redfish protocols.
                </p>
              </div>
            )}

            {activeSection === "hierarchy" && (
              <div>
                <h3 className="text-sm font-bold text-slate-900 border-b border-slate-300 pb-1 mb-3">
                  4. 3D Rack Hierarchy
                </h3>
                <p className="text-slate-700 mb-2">
                  Visualize your data center room layouts in interactive 3D perspective. Filter by thermal heatmaps, power density per rack, or blade server placement.
                </p>
              </div>
            )}

            {activeSection === "aiops" && (
              <div>
                <h3 className="text-sm font-bold text-slate-900 border-b border-slate-300 pb-1 mb-3">
                  5. AIOps Anomaly Engine
                </h3>
                <p className="text-slate-700 mb-2">
                  The embedded Tyrone AI engine continuously scans telemetry streams for abnormal thermal drift, fan degradation, and power spikes before hardware failure occurs.
                </p>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}