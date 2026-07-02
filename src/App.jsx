import React, { useMemo, useState } from "react";

const sampleText = `Client               → UserService API
UserService API      → FusionAuth(ext), Profile API, Audit Log
FusionAuth           → UserService API
Profile API          → Database
Audit Log            → Observability(ext)
Database             → Backup Service
Backup Service       → Object Storage(ext)`;

const sampleFlows = [
  {
    id: "sample-login-flow",
    name: "Login",
    description: "Credential login from browser request through identity provider and back to the client.",
    steps: [
      { unit: "Client", type: "frontend", action: "Submit credentials" },
      { unit: "UserService API", type: "api", action: "Validate request and start authentication" },
      { unit: "FusionAuth", type: "external", action: "Authenticate credentials" },
      { unit: "UserService API", type: "api", action: "Create application session" },
      { unit: "Client", type: "frontend", action: "Receive login response" },
    ],
  },
];

const initialForm = { name: "", dependencies: "", highRisk: false };
const flowStepTypes = ["frontend", "api", "service", "external", "database", "event"];
const flowStepColors = ["#2563eb", "#dc2626", "#16a34a", "#9333ea", "#ea580c", "#0891b2", "#be123c", "#4f46e5"];
const exportTypes = {
  txt: "text/plain",
  json: "application/json",
  csv: "text/csv",
};

function normalizeName(name) {
  return String(name ?? "").trim().replace(/\s+/g, " ");
}

function parseDependencyToken(token) {
  const trimmed = token.trim();
  const match = trimmed.match(/^(.+?)\(([^)]+)\)$/);
  if (!match) return { name: normalizeName(trimmed), label: "", external: false };

  const label = match[2].trim();
  return {
    name: normalizeName(match[1]),
    label,
    external: label.toLowerCase() === "ext",
  };
}

function parseDependencyList(text) {
  return String(text)
    .split(",")
    .map(parseDependencyToken)
    .filter((dependency) => dependency.name.length > 0);
}

function unitsToMap(units) {
  return new Map(units.map((unit) => [unit.name, unit]));
}

function ensureUnit(map, name, options = {}) {
  const cleanName = normalizeName(name);
  if (!cleanName) return null;

  const existing = map.get(cleanName);
  if (existing) {
    map.set(cleanName, { ...existing, ...options });
    return map.get(cleanName);
  }

  const unit = {
    name: cleanName,
    dependencies: [],
    highRisk: Boolean(options.highRisk),
    external: Boolean(options.external),
  };
  map.set(cleanName, unit);
  return unit;
}

function parseImport(text) {
  const trimmed = text.trim();
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) return parseJsonImport(trimmed);

  const map = new Map();
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  lines.forEach((line) => {
    const parts = line.split(/\s*(?:→|->|=>)\s*/);
    const unit = ensureUnit(map, parts[0]);
    if (!unit) return;

    const dependencies = parts[1] ? parseDependencyList(parts.slice(1).join("→")) : [];
    map.set(unit.name, { ...unit, dependencies });
    dependencies.forEach((dependency) => {
      ensureUnit(map, dependency.name, { external: dependency.external });
    });
  });

  return [...map.values()];
}

function parseJsonImport(text) {
  const parsed = JSON.parse(text);
  const units = Array.isArray(parsed) ? parsed : parsed.units;
  if (!Array.isArray(units)) throw new Error("JSON import expects an array or an object with a units array.");

  const map = new Map();
  units.forEach((item) => {
    const unit = ensureUnit(map, item.name, {
      highRisk: Boolean(item.highRisk),
      external: Boolean(item.external),
    });
    if (!unit) return;

    const dependencies = Array.isArray(item.dependencies)
      ? item.dependencies
          .map((dependency) => ({
            name: normalizeName(dependency.name ?? dependency),
            label: dependency.label ?? "",
            external: Boolean(dependency.external),
          }))
          .filter((dependency) => dependency.name)
      : [];
    map.set(unit.name, { ...unit, dependencies });
  });

  map.forEach((unit) => {
    unit.dependencies.forEach((dependency) => ensureUnit(map, dependency.name, { external: dependency.external }));
  });

  return [...map.values()];
}

function parseFlowsFromImport(text, units = []) {
  const trimmed = text.trim();
  if (!trimmed.startsWith("{")) return [];

  const parsed = JSON.parse(trimmed);
  if (!Array.isArray(parsed.flows)) return [];
  return parsed.flows.map((flow) => normalizeFlow(flow, units)).filter((flow) => flow.steps.length > 1);
}

function inferStepType(unit) {
  if (unit?.external) return "external";

  const name = unit?.name?.toLowerCase() ?? "";
  if (name.includes("client") || name.includes("frontend") || name.includes("browser")) return "frontend";
  if (name.includes("api")) return "api";
  if (name.includes("database") || name.includes("db")) return "database";
  return "service";
}

function normalizeFlowStep(step, units = []) {
  if (typeof step === "string") {
    const unit = units.find((item) => item.name === step);
    return { unit: normalizeName(step), type: inferStepType(unit), action: "" };
  }

  const unitName = normalizeName(step.unit ?? step.name);
  const unit = units.find((item) => item.name === unitName);
  const type = flowStepTypes.includes(step.type) ? step.type : inferStepType(unit);
  return {
    unit: unitName,
    type,
    action: String(step.action ?? "").trim(),
  };
}

function normalizeFlow(flow, units = []) {
  const steps = Array.isArray(flow.steps)
    ? flow.steps.map((step) => normalizeFlowStep(step, units)).filter((step) => step.unit)
    : [];

  return {
    id: flow.id ?? crypto.randomUUID(),
    name: normalizeName(flow.name) || "Untitled flow",
    description: String(flow.description ?? "").trim(),
    steps,
  };
}

function getFlowUnitNames(flowSteps) {
  return flowSteps.map((step) => (typeof step === "string" ? step : step.unit)).filter(Boolean);
}

function serializeDependency(dependency) {
  if (!dependency.label) return dependency.name;
  return `${dependency.name}(${dependency.label})`;
}

function buildEdges(units) {
  return units.flatMap((unit) =>
    unit.dependencies.map((dependency) => ({
      id: `${unit.name}->${dependency.name}:${dependency.label}`,
      source: unit.name,
      target: dependency.name,
      label: dependency.label,
      self: unit.name === dependency.name,
    })),
  );
}

function exportText(units) {
  return units
    .filter((unit) => !unit.external || unit.dependencies.length > 0)
    .map((unit) => `${unit.name} → ${unit.dependencies.map(serializeDependency).join(", ")}`)
    .join("\n");
}

function exportJson(units, flows) {
  return JSON.stringify({ units, flows }, null, 2);
}

function csvCell(value) {
  const text = String(value);
  return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function exportCsv(units) {
  const rows = [["source", "dependency", "label", "sourceHighRisk", "dependencyExternal"]];
  units.forEach((unit) => {
    if (!unit.dependencies.length) {
      rows.push([unit.name, "", "", unit.highRisk, unit.external]);
      return;
    }
    unit.dependencies.forEach((dependency) => {
      rows.push([unit.name, dependency.name, dependency.label, unit.highRisk, dependency.external]);
    });
  });
  return rows.map((row) => row.map(csvCell).join(",")).join("\n");
}

function createLayout(units) {
  const width = 1120;
  const height = 620;
  const centerX = width / 2;
  const centerY = height / 2;
  const radiusX = 410;
  const radiusY = 235;

  const nodes = units.map((unit, index) => {
    const angle = (Math.PI * 2 * index) / Math.max(units.length, 1) - Math.PI / 2;
    return {
      ...unit,
      x: centerX + Math.cos(angle) * radiusX,
      y: centerY + Math.sin(angle) * radiusY,
    };
  });

  return { width, height, nodes, nodeByName: new Map(nodes.map((node) => [node.name, node])) };
}

function getAssessment(unitName, edges) {
  if (!unitName) return { connectedNodes: new Set(), upstream: new Set(), downstream: new Set(), edgeIds: new Set() };

  const upstream = new Set();
  const downstream = new Set();
  const edgeIds = new Set();
  edges.forEach((edge) => {
    if (edge.source === unitName) {
      downstream.add(edge.target);
      edgeIds.add(edge.id);
    }
    if (edge.target === unitName) {
      upstream.add(edge.source);
      edgeIds.add(edge.id);
    }
  });

  return {
    upstream,
    downstream,
    edgeIds,
    connectedNodes: new Set([unitName, ...upstream, ...downstream]),
  };
}

export default function App() {
  const [units, setUnits] = useState(() => parseImport(sampleText));
  const [importText, setImportText] = useState(sampleText);
  const [unitForm, setUnitForm] = useState(initialForm);
  const [search, setSearch] = useState("");
  const [selectedUnit, setSelectedUnit] = useState("");
  const [mode, setMode] = useState("assess");
  const [activeTool, setActiveTool] = useState("import");
  const [flowName, setFlowName] = useState("Login");
  const [flowDescription, setFlowDescription] = useState("");
  const [draftFlow, setDraftFlow] = useState([]);
  const [flows, setFlows] = useState(() => sampleFlows.map((flow) => normalizeFlow(flow, parseImport(sampleText))));
  const [selectedFlowId, setSelectedFlowId] = useState(sampleFlows[0].id);
  const [exportFormat, setExportFormat] = useState("txt");
  const [exportValue, setExportValue] = useState("");
  const [message, setMessage] = useState("");

  const edges = useMemo(() => buildEdges(units), [units]);
  const layout = useMemo(() => createLayout(units), [units]);
  const selectedFlow = flows.find((flow) => flow.id === selectedFlowId);
  const selectedUnitDetails = units.find((unit) => unit.name === selectedUnit);
  const visibleFlowSteps = selectedFlow?.steps ?? draftFlow;
  const visibleFlowNames = getFlowUnitNames(visibleFlowSteps);
  const assessment = useMemo(() => getAssessment(selectedUnit, edges), [selectedUnit, edges]);
  const filteredUnits = units
    .filter((unit) => unit.name.toLowerCase().includes(search.toLowerCase()))
    .sort((a, b) => a.name.localeCompare(b.name));

  const stats = {
    units: units.length,
    edges: edges.length,
    highRisk: units.filter((unit) => unit.highRisk).length,
    flows: flows.length,
  };

  function importData() {
    try {
      const imported = parseImport(importText);
      const importedFlows = parseFlowsFromImport(importText, imported);
      setUnits(imported);
      setSelectedUnit(imported[0]?.name ?? "");
      setFlows(importedFlows);
      setSelectedFlowId(importedFlows[0]?.id ?? "");
      setDraftFlow([]);
      setMessage(`Imported ${imported.length} units and ${importedFlows.length} flows.`);
    } catch (error) {
      setMessage(error.message);
    }
  }

  function saveUnit(event) {
    event.preventDefault();
    const cleanName = normalizeName(unitForm.name);
    if (!cleanName) return;

    const map = unitsToMap(units);
    const existing = map.get(cleanName);
    const unit = {
      name: cleanName,
      dependencies: parseDependencyList(unitForm.dependencies),
      highRisk: unitForm.highRisk,
      external: existing?.external ?? false,
    };
    map.set(cleanName, unit);
    unit.dependencies.forEach((dependency) => ensureUnit(map, dependency.name, { external: dependency.external }));

    setUnits([...map.values()]);
    setSelectedUnit(cleanName);
    setUnitForm(initialForm);
    setMessage(`${cleanName} saved.`);
  }

  function editUnit(unit) {
    setUnitForm({
      name: unit.name,
      dependencies: unit.dependencies.map(serializeDependency).join(", "),
      highRisk: unit.highRisk,
    });
  }

  function removeUnit(name) {
    setUnits((current) =>
      current
        .filter((unit) => unit.name !== name)
        .map((unit) => ({
          ...unit,
          dependencies: unit.dependencies.filter((dependency) => dependency.name !== name),
        })),
    );
    setDraftFlow((current) => current.filter((step) => step.unit !== name));
    setFlows((current) => current.map((flow) => ({ ...flow, steps: flow.steps.filter((step) => step.unit !== name) })));
    if (selectedUnit === name) setSelectedUnit("");
  }

  function toggleRisk(name) {
    setUnits((current) => current.map((unit) => (unit.name === name ? { ...unit, highRisk: !unit.highRisk } : unit)));
  }

  function handleUnitClick(name) {
    if (mode === "flow") {
      const unit = units.find((item) => item.name === name);
      setDraftFlow((current) => [...current, { unit: name, type: inferStepType(unit), action: "" }]);
      setSelectedFlowId("");
      return;
    }
    setSelectedUnit(name);
  }

  function updateFlowStep(index, field, value) {
    setDraftFlow((current) =>
      current.map((step, stepIndex) => (stepIndex === index ? { ...step, [field]: value } : step)),
    );
    setSelectedFlowId("");
  }

  function removeFlowStep(index) {
    setDraftFlow((current) => current.filter((_, stepIndex) => stepIndex !== index));
    setSelectedFlowId("");
  }

  function undoFlowStep() {
    setDraftFlow((current) => current.slice(0, -1));
  }

  function saveFlow() {
    const cleanName = normalizeName(flowName);
    if (!cleanName || draftFlow.length < 2) {
      setMessage("Name the flow and add at least two units.");
      return;
    }

    const flow = normalizeFlow({
      id: crypto.randomUUID(),
      name: cleanName,
      description: flowDescription,
      steps: draftFlow,
    }, units);
    setFlows((current) => [...current, flow]);
    setSelectedFlowId(flow.id);
    setDraftFlow([]);
    setFlowName("");
    setFlowDescription("");
    setMode("assess");
    setMessage(`${cleanName} saved.`);
  }

  function removeFlow(id) {
    setFlows((current) => current.filter((flow) => flow.id !== id));
    if (selectedFlowId === id) setSelectedFlowId("");
  }

  function clearHighlights() {
    setSelectedUnit("");
    setSelectedFlowId("");
    setDraftFlow([]);
    setMessage("Highlights cleared.");
  }

  function produceExport(format) {
    setExportFormat(format);
    const value = {
      txt: exportText(units),
      json: exportJson(units, flows),
      csv: exportCsv(units),
    }[format];
    setExportValue(value);
  }

  function downloadExport() {
    const value = exportValue || {
      txt: exportText(units),
      json: exportJson(units, flows),
      csv: exportCsv(units),
    }[exportFormat];
    const blob = new Blob([value], { type: exportTypes[exportFormat] });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `dep-graphico.${exportFormat}`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  return (
    <main className="app-shell">
      <aside className="sidebar" aria-label="Dependency graph controls">
        <section className="brand-block">
          <p className="eyebrow">Flow Mapper</p>
          <h1>Dep Graphico</h1>
          <p className="lede">Map systems, assess dependencies, and trace user journeys across services.</p>
        </section>

        <nav className="tool-tabs" aria-label="Workspace tools">
          {["import", "unit", "flow", "export"].map((tool) => (
            <button
              className={activeTool === tool ? "active" : ""}
              key={tool}
              type="button"
              onClick={() => setActiveTool(tool)}
            >
              {tool}
            </button>
          ))}
        </nav>

        {activeTool === "import" && (
          <section className="panel">
            <div className="panel-heading">
              <h2>Import Map</h2>
            </div>
            <textarea value={importText} onChange={(event) => setImportText(event.target.value)} spellCheck="false" />
            <div className="button-row">
              <button type="button" onClick={importData}>Import</button>
              <button className="secondary" type="button" onClick={() => setImportText(sampleText)}>Sample</button>
              <button
                className="secondary danger"
                type="button"
                onClick={() => {
                  setUnits([]);
                  setFlows([]);
                  setDraftFlow([]);
                  setSelectedFlowId("");
                }}
              >
                Clear Map
              </button>
            </div>
          </section>
        )}

        {activeTool === "unit" && (
          <section className="panel">
            <div className="panel-heading">
              <h2>{unitForm.name ? "Edit Unit" : "Add Unit"}</h2>
            </div>
            <form onSubmit={saveUnit}>
              <label>
                Unit name
                <input
                  value={unitForm.name}
                  onChange={(event) => setUnitForm({ ...unitForm, name: event.target.value })}
                  type="text"
                  autoComplete="off"
                  required
                  placeholder="payment-service"
                />
              </label>
              <label>
                Depends on
                <input
                  value={unitForm.dependencies}
                  onChange={(event) => setUnitForm({ ...unitForm, dependencies: event.target.value })}
                  type="text"
                  autoComplete="off"
                  placeholder="security, logging, QMS(ext)"
                />
              </label>
              <label className="checkbox-line">
                <input
                  checked={unitForm.highRisk}
                  onChange={(event) => setUnitForm({ ...unitForm, highRisk: event.target.checked })}
                  type="checkbox"
                />
                High risk system
              </label>
              <button type="submit">Save Unit</button>
            </form>
          </section>
        )}

        {activeTool === "flow" && (
          <section className="panel flow-editor-panel">
            <div className="panel-heading">
              <h2>Trace Flow</h2>
            </div>
            <label>
              Flow name
              <input value={flowName} onChange={(event) => setFlowName(event.target.value)} type="text" placeholder="Login" />
            </label>
            <label>
              Description
              <input
                value={flowDescription}
                onChange={(event) => setFlowDescription(event.target.value)}
                type="text"
                placeholder="What user journey or API call is this?"
              />
            </label>
            <div className="flow-step-editor" aria-label="Draft flow steps">
              {draftFlow.length ? (
                draftFlow.map((step, index) => (
                  <article className="flow-step-form" key={`${step.unit}-${index}`}>
                    <div className="step-number">{index + 1}</div>
                    <div className="step-fields">
                      <strong>{step.unit}</strong>
                      <select value={step.type} onChange={(event) => updateFlowStep(index, "type", event.target.value)}>
                        {flowStepTypes.map((type) => <option key={type} value={type}>{type}</option>)}
                      </select>
                      <input
                        value={step.action}
                        onChange={(event) => updateFlowStep(index, "action", event.target.value)}
                        type="text"
                        placeholder="request, response, validation, event..."
                      />
                    </div>
                    <button className="icon-button" type="button" aria-label={`Remove ${step.unit}`} onClick={() => removeFlowStep(index)}>
                      ×
                    </button>
                  </article>
                ))
              ) : (
                <p className="hint">Switch to Flow mode, then click units in the graph or unit list to build the sequence.</p>
              )}
            </div>
            <div className="button-row flow-editor-actions">
              <button type="button" onClick={saveFlow}>Save Flow</button>
              <button className="secondary" type="button" onClick={undoFlowStep}>Undo</button>
              <button className="secondary danger" type="button" onClick={() => setDraftFlow([])}>Reset</button>
            </div>
          </section>
        )}

        {activeTool === "export" && (
          <section className="panel">
            <div className="panel-heading">
              <h2>Export</h2>
            </div>
            <div className="button-grid format-grid">
              <button className="secondary" type="button" onClick={() => produceExport("txt")}>Text</button>
              <button className="secondary" type="button" onClick={() => produceExport("json")}>JSON</button>
              <button className="secondary" type="button" onClick={() => produceExport("csv")}>CSV</button>
            </div>
            <textarea value={exportValue} readOnly aria-label="Export output" />
            <div className="panel-footer">
              <button type="button" onClick={downloadExport}>Download {exportFormat.toUpperCase()}</button>
            </div>
          </section>
        )}

        {message && <p className="toast">{message}</p>}
      </aside>

      <section className="workspace">
        <header className="toolbar">
          <div>
            <p className="eyebrow">System and Flow View</p>
            <h2>Service Flow Graph</h2>
          </div>
          <div className="stats" aria-label="Graph summary">
            <span><strong>{stats.units}</strong> units</span>
            <span><strong>{stats.edges}</strong> links</span>
            <span><strong>{stats.flows}</strong> flows</span>
            <span><strong>{stats.highRisk}</strong> high risk</span>
          </div>
        </header>

        <section className="command-rail" aria-label="Graph interaction controls">
          <div className="mode-switch">
            <button className={mode === "assess" ? "active" : ""} type="button" onClick={() => setMode("assess")}>Assess</button>
            <button className={mode === "flow" ? "active" : ""} type="button" onClick={() => setMode("flow")}>Flow</button>
          </div>
          {mode === "assess" && (
            <label className="command-field">
              <span>Unit</span>
              <select value={selectedUnit} onChange={(event) => setSelectedUnit(event.target.value)}>
                <option value="">Overview</option>
                {units.map((unit) => <option key={unit.name} value={unit.name}>{unit.name}</option>)}
              </select>
            </label>
          )}
          {mode === "flow" && (
            <div className="flow-command">
              <span>{draftFlow.length ? `${draftFlow.length} steps in draft` : "Click units to build the runtime sequence"}</span>
              <button type="button" onClick={() => setActiveTool("flow")}>Edit Flow</button>
              <button className="secondary" type="button" onClick={undoFlowStep}>Undo Step</button>
            </div>
          )}
          <button className="secondary clear-highlights-button" type="button" onClick={clearHighlights}>
            Clear Highlights
          </button>
        </section>

        {visibleFlowSteps.length > 1 && (
          <FlowSequenceLane
            flowName={selectedFlow?.name ?? (flowName || "Draft trace")}
            selectedUnit={selectedUnit}
            steps={visibleFlowSteps}
            onStepClick={(unit) => {
              setSelectedUnit(unit);
              setMode("assess");
            }}
          />
        )}

        <section className="graph-layout">
          <Graph
            edges={edges}
            layout={layout}
            assessment={assessment}
            selectedUnit={selectedUnit}
            flowSteps={visibleFlowNames}
            mode={mode}
            onUnitClick={handleUnitClick}
          />

          <aside className="inspector" aria-label="Graph inspector">
            <section className="inspector-section selected-panel">
              <div className="table-heading compact">
                <h2>{selectedUnitDetails ? "Selected" : "Overview"}</h2>
              </div>
              {selectedUnitDetails ? (
                <div className="selected-unit">
                  <div>
                    <p className="eyebrow">Unit</p>
                    <strong>{selectedUnitDetails.name}</strong>
                    <span>{selectedUnitDetails.dependencies.length} dependencies</span>
                  </div>
                  <div className="selected-actions">
                    <button className="secondary" type="button" onClick={() => toggleRisk(selectedUnitDetails.name)}>
                      {selectedUnitDetails.highRisk ? "Unset Risk" : "Mark Risk"}
                    </button>
                    <button
                      className="secondary"
                      type="button"
                      onClick={() => {
                        editUnit(selectedUnitDetails);
                        setActiveTool("unit");
                      }}
                    >
                      Edit
                    </button>
                    <button className="secondary danger" type="button" onClick={() => removeUnit(selectedUnitDetails.name)}>Remove</button>
                  </div>
                </div>
              ) : (
                <div className="selected-unit muted-copy">
                  <strong>{stats.units} units, {stats.edges} dependency links</strong>
                  <span>Select a unit to inspect its connections.</span>
                </div>
              )}
            </section>

            <section className="inspector-section">
              <div className="table-heading compact">
                <h2>Units</h2>
                <input value={search} onChange={(event) => setSearch(event.target.value)} type="search" placeholder="Filter" />
              </div>
              <div className="unit-list">
                {filteredUnits.map((unit) => (
                  <UnitCard
                    key={unit.name}
                    unit={unit}
                    selected={selectedUnit === unit.name}
                    connected={assessment.connectedNodes.has(unit.name)}
                    onClick={() => handleUnitClick(unit.name)}
                  />
                ))}
              </div>
            </section>

            <section className="inspector-section flow-traces-section">
              <div className="table-heading compact">
                <h2>Flow Traces</h2>
              </div>
              <div className="flow-traces-scroll">
                <div className="flow-draft">
                  <p className="eyebrow">{selectedFlow ? selectedFlow.name : "Draft trace"}</p>
                  {selectedFlow?.description && <span>{selectedFlow.description}</span>}
                  <strong>{visibleFlowNames.length ? visibleFlowNames.join(" → ") : "No path selected"}</strong>
                </div>
                {visibleFlowSteps.length > 0 && (
                  <ol className="trace-list">
                    {visibleFlowSteps.map((step, index) => (
                      <li key={`${step.unit}-${index}`}>
                        <span className={`step-type ${step.type}`}>{step.type}</span>
                        <strong>{step.unit}</strong>
                        {step.action && <p>{step.action}</p>}
                      </li>
                    ))}
                  </ol>
                )}
                <div className="flow-list">
                  {flows.map((flow) => (
                    <article className={`flow-card ${flow.id === selectedFlowId ? "selected" : ""}`} key={flow.id}>
                      <button type="button" onClick={() => setSelectedFlowId(flow.id)}>
                        <strong>{flow.name}</strong>
                        <span>{getFlowUnitNames(flow.steps).join(" → ")}</span>
                      </button>
                      <button className="small-button secondary" type="button" onClick={() => removeFlow(flow.id)}>Remove</button>
                    </article>
                  ))}
                </div>
              </div>
            </section>
          </aside>
        </section>
      </section>
    </main>
  );
}

function Graph({ edges, layout, assessment, selectedUnit, flowSteps, mode, onUnitClick }) {
  const flowNodes = new Set(flowSteps);

  return (
    <section className={`graph-card ${mode === "flow" ? "is-flow-mode" : ""}`} aria-label="Dependency diagram">
      <svg viewBox={`0 0 ${layout.width} ${layout.height}`} role="img" aria-label="Service dependency graph">
        <defs>
          <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M 0 0 L 10 5 L 0 10 z" fill="currentColor" />
          </marker>
        </defs>
        <g className="edges">
          {edges.map((edge) => (
            <Edge
              key={edge.id}
              edge={edge}
              source={layout.nodeByName.get(edge.source)}
              target={layout.nodeByName.get(edge.target)}
              assessed={assessment.edgeIds.has(edge.id)}
              muted={selectedUnit && !assessment.edgeIds.has(edge.id)}
            />
          ))}
        </g>
        <g className="nodes">
          {layout.nodes.map((node) => {
            const selected = selectedUnit === node.name;
            const connected = assessment.connectedNodes.has(node.name);
            const inFlow = flowNodes.has(node.name);
            return (
              <g
                key={node.name}
                className={[
                  "node",
                  selected ? "selected" : "",
                  connected ? "connected" : "",
                  inFlow ? "in-flow" : "",
                  node.highRisk ? "risk" : "",
                  node.external ? "external" : "",
                  selectedUnit && !connected && !inFlow ? "muted" : "",
                ].join(" ")}
                transform={`translate(${node.x - 74} ${node.y - 29})`}
                onClick={() => onUnitClick(node.name)}
              >
                <rect width="148" height="58" rx="7" />
                <text x="74" y="34" textAnchor="middle">{shorten(node.name, 18)}</text>
              </g>
            );
          })}
        </g>
      </svg>
    </section>
  );
}

function FlowSequenceLane({ flowName, selectedUnit, steps, onStepClick }) {
  return (
    <section className="flow-sequence-lane" aria-label={`${flowName} sequence`}>
      <div className="flow-sequence-heading">
        <p className="eyebrow">Selected Flow</p>
        <strong>{flowName}</strong>
      </div>
      <div className="flow-sequence-scroll">
        {steps.map((step, index) => {
          const color = flowStepColors[index % flowStepColors.length];
          return (
            <React.Fragment key={`${step.unit}-${index}`}>
              <button
                className={`flow-sequence-step ${selectedUnit === step.unit ? "active" : ""}`}
                style={{ "--step-color": color }}
                type="button"
                onClick={() => onStepClick(step.unit)}
              >
                <span className="flow-sequence-number">Step {index + 1}</span>
                <div>
                  <strong>{step.unit}</strong>
                  <span>{step.type}</span>
                  {step.action && <p>{step.action}</p>}
                </div>
              </button>
              {index < steps.length - 1 && (
                <div className="flow-sequence-arrow" style={{ "--step-color": color }} aria-hidden="true">
                  <span />
                </div>
              )}
            </React.Fragment>
          );
        })}
      </div>
    </section>
  );
}

function Edge({ edge, source, target, assessed, muted }) {
  if (!source || !target) return null;

  if (edge.self) {
    const labelX = source.x;
    const labelY = source.y - 86;
    return (
      <g className={`edge-group ${assessed ? "assessed" : ""} ${muted ? "muted" : ""}`}>
        <path
          className="edge self"
          d={`M ${source.x + 58} ${source.y - 18} C ${source.x + 118} ${source.y - 86}, ${source.x - 118} ${source.y - 86}, ${source.x - 58} ${source.y - 18}`}
        />
        {edge.label && <text className="edge-label" x={labelX} y={labelY} textAnchor="middle">{edge.label}</text>}
      </g>
    );
  }

  const dx = target.x - source.x;
  const dy = target.y - source.y;
  const distance = Math.hypot(dx, dy) || 1;
  const startX = source.x + (dx / distance) * 78;
  const startY = source.y + (dy / distance) * 32;
  const endX = target.x - (dx / distance) * 82;
  const endY = target.y - (dy / distance) * 34;
  const curve = Math.min(90, distance * 0.18);
  const midX = (startX + endX) / 2;
  const midY = (startY + endY) / 2;
  const normalX = -dy / distance;
  const normalY = dx / distance;

  return (
    <g className={`edge-group ${assessed ? "assessed" : ""} ${muted ? "muted" : ""}`}>
      <path className="edge" d={`M ${startX} ${startY} Q ${midX + normalX * curve} ${midY + normalY * curve}, ${endX} ${endY}`} />
      {edge.label && <text className="edge-label" x={midX + normalX * curve} y={midY + normalY * curve - 8} textAnchor="middle">{edge.label}</text>}
    </g>
  );
}

function UnitCard({ unit, selected, connected, onClick }) {
  return (
    <article className={`unit-card ${selected ? "selected" : ""} ${connected ? "connected" : ""}`}>
      <span className={`risk-toggle ${unit.highRisk ? "is-risk" : ""}`} aria-label={unit.highRisk ? "High risk" : "Normal risk"} />
      <button className="unit-card-main" type="button" onClick={onClick}>
        <div>
          <h3>{unit.name}</h3>
          <p>{unit.dependencies.length ? `Depends on ${unit.dependencies.map(serializeDependency).join(", ")}` : unit.external ? "External dependency" : "No dependencies"}</p>
        </div>
      </button>
    </article>
  );
}

function shorten(text, limit) {
  return text.length > limit ? `${text.slice(0, limit - 1)}…` : text;
}
