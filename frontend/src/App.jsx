
// App.jsx — PART 1 of 2
import React, { useState, useEffect } from "react";
import axios from "axios";
import { motion, AnimatePresence } from "framer-motion";

const API = "http://127.0.0.1:5000/api";

/* -------------------------------
   Enterprise Heatmap Color Scale
---------------------------------*/
function heatColor(value, maxVal) {
  if (!maxVal) return "rgba(227,242,255,0.6)";
  const ratio = Math.min(1, value / maxVal);
  const start = { r: 227, g: 242, b: 255 };
  const mid = { r: 59, g: 130, b: 246 };
  const end = { r: 12, g: 74, b: 161 };

  let r, g, b;
  if (ratio < 0.5) {
    const t = ratio / 0.5;
    r = Math.round(start.r + (mid.r - start.r) * t);
    g = Math.round(start.g + (mid.g - start.g) * t);
    b = Math.round(start.b + (mid.b - start.b) * t);
  } else {
    const t = (ratio - 0.5) / 0.5;
    r = Math.round(mid.r + (end.r - mid.r) * t);
    g = Math.round(mid.g + (end.g - mid.g) * t);
    b = Math.round(mid.b + (end.b - mid.b) * t);
  }
  return `rgba(${r}, ${g}, ${b}, 0.95)`;
}

function matrixMax(mat) {
  if (!mat || !mat.length) return 1;
  let m = 0;
  mat.forEach((r) => r.forEach((v) => (m = Math.max(m, v))));
  return m || 1;
}

/* Enterprise Tab component */
function EnterpriseTab({ active, onClick, children }) {
  return (
    <button
      onClick={onClick}
      className={`px-3 py-1.5 rounded-md text-sm font-medium transition ${
        active
          ? "bg-sky-600 text-white shadow-sm"
          : "bg-transparent text-slate-700 dark:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-700/60"
      }`}
    >
      {children}
    </button>
  );
}

export default function App() {
  /* ----------------------- STATE ------------------------ */
  const [file, setFile] = useState(null); // AUM file handle
  const [frequencyFile, setFrequencyFile] = useState(null); // Frequency CSV handle
  const [frequencyCSVText, setFrequencyCSVText] = useState(null); // parsed frequency CSV text
  const [aum, setAum] = useState(null);
  const [aumTable, setAumTable] = useState(null);
  const [transpose, setTranspose] = useState(null);

  const [k, setK] = useState(2);
  const [autoResult, setAutoResult] = useState(null); // API response (paper + weighted)
  const [display, setDisplay] = useState(null); // current UI display

  const [dissimMax, setDissimMax] = useState(1);
  const [activeTab, setActiveTab] = useState("matrix");
  const [selectedOptimalIndex, setSelectedOptimalIndex] = useState({ mode: "paper", idx: 0 });
  const [darkMode, setDarkMode] = useState(false);

  // Sidebar algorithm toggle: "paper" or "weighted"
  const [sidebarMode, setSidebarMode] = useState("paper");

  // Flow steps (kept minimal)
  const flowSteps = [
    "AUM loaded",
    "Transpose computed",
    "Dissimilarity Matrix computed",
    "All medoid combinations evaluated",
    "Attributes assigned to nearest medoid",
    "DC computed and fragments formed",
  ];
  const [flowIndex, setFlowIndex] = useState(0);
  const [flowPlaying, setFlowPlaying] = useState(false);

  useEffect(() => {
    let timer;
    if (flowPlaying) {
      timer = setInterval(() => {
        setFlowIndex((i) => {
          if (i >= flowSteps.length - 1) {
            setFlowPlaying(false);
            return i;
          }
          return i + 1;
        });
      }, 850);
    }
    return () => clearInterval(timer);
  }, [flowPlaying]);

  // Sync Tailwind dark class on documentElement
  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) root.classList.add("dark");
    else root.classList.remove("dark");
  }, [darkMode]);

  /* ------------------ UPLOAD AUM --------------------- */
  const uploadFile = async () => {
    if (!file) return alert("Select AUM CSV file.");
    const fd = new FormData();
    fd.append("file", file);

    try {
      const res = await axios.post(`${API}/upload-aum`, fd);
      // API returns table objects
      setAum(res.data.aum);
      setAumTable(JSON.parse(JSON.stringify(res.data.aum)));
      setTranspose(JSON.parse(JSON.stringify(res.data.transpose)));
      setAutoResult(null);
      setDisplay(null);
      alert("AUM uploaded.");
    } catch (err) {
      alert("Upload failed: " + (err?.message || err));
    }
  };

  /* ------------------ UPLOAD FREQUENCY CSV ------------------ */
  // We store raw CSV text and send to backend as string when running weighted mode
  const handleFrequencyFile = (fileHandle) => {
    if (!fileHandle) {
      setFrequencyFile(null);
      setFrequencyCSVText(null);
      return;
    }
    setFrequencyFile(fileHandle);
    const reader = new FileReader();
    reader.onload = (e) => {
      const text = e.target.result;
      setFrequencyCSVText(text);
    };
    reader.onerror = () => {
      alert("Failed to read frequency file.");
    };
    reader.readAsText(fileHandle);
  };

  /* ------------------ RUN K-MEDOID (paper + weighted) ------------------- */
  // Sends aum and optional frequencyCSVText to backend. Backend should compute both
  const runKMedoid = async () => {
    if (!aum) return alert("Upload AUM first.");
    try {
      const payload = {
        aum: aum,
        k: parseInt(k),
        frequency_csv: frequencyCSVText || null, // backend uses null => no weighting
      };

      const start = performance.now();
      const res = await axios.post(`${API}/run-kmedoid`, payload);
      const end = performance.now();
      res.data.exec_time_s = ((end - start) / 1000).toFixed(4);

      setAutoResult(res.data);

      // default display: sidebarMode choice (paper or weighted) if available
      if (sidebarMode === "weighted" && res.data.weighted_dissimilarity_matrix) {
        // pick first weighted medoid set
        if (res.data.weighted_optimal_medoids && res.data.weighted_optimal_medoids.length) {
          computeDisplay(res.data.weighted_dissimilarity_matrix, res.data.weighted_optimal_medoids, 0, "weighted");
          setSelectedOptimalIndex({ mode: "weighted", idx: 0 });
        }
      } else {
        // default to paper
        if (res.data.optimal_medoids && res.data.optimal_medoids.length) {
          computeDisplay(res.data.dissimilarity_matrix, res.data.optimal_medoids, 0, "paper");
          setSelectedOptimalIndex({ mode: "paper", idx: 0 });
        }
      }

      // dissimilarity matrix max for color scale
      const matToCheck = res.data.dissimilarity_matrix?.matrix || res.data.weighted_dissimilarity_matrix?.matrix;
      setDissimMax(matrixMax(matToCheck || [[]]));
      alert("K-Medoid run complete.");
    } catch (err) {
      alert("Run failed: " + (err?.message || err));
    }
  };

  /* ------------------ DISPLAY COMPUTATION ------------------ */
  const computeDisplay = (dissim, medoidSets, index, mode = "paper") => {
    if (!dissim || !medoidSets || medoidSets.length === 0) return;
    const attrs = dissim.attributes;
    const mat = dissim.matrix;
    const chosen = medoidSets[index];
    const medoidIdxs = chosen.map((m) => attrs.indexOf(m));

    const assigned = [];
    const distTable = [];
    const labels = [];

    for (let i = 0; i < attrs.length; i++) {
      const rowDist = {};
      let bestMed = 0;
      let bestVal = mat[i][medoidIdxs[0]];

      medoidIdxs.forEach((mIdx, j) => {
        rowDist[chosen[j]] = mat[i][mIdx];
        if (mat[i][mIdx] < bestVal) {
          bestVal = mat[i][mIdx];
          bestMed = j;
        }
      });

      assigned.push({
        attribute: attrs[i],
        assigned_medoid: chosen[bestMed],
        distance: bestVal,
      });

      distTable.push({
        attribute: attrs[i],
        to_medoids: rowDist,
      });

      labels.push(bestMed);
    }

    const clusters = {};
    chosen.forEach((m) => (clusters[m] = []));
    labels.forEach((lb, i) => clusters[chosen[lb]].push(attrs[i]));

    const dc = assigned.reduce((s, x) => s + x.distance, 0);

    setDisplay({
      medoids: chosen,
      clusters,
      assigned_distances: assigned,
      distances_to_medoids: distTable,
      dissimilarity_matrix: dissim,
      dc,
      mode,
    });

    setDissimMax(matrixMax(mat));
  };

  /* ------------------ TABLE RENDERER ------------------ */
  const renderTable = (obj) => {
    if (!obj) return null;
    return (
      <div className="overflow-auto border border-gray-200 dark:border-slate-700 rounded-md bg-white dark:bg-slate-800">
        <table className="min-w-full text-sm">
          <thead className="bg-gray-50 dark:bg-slate-700">
            <tr>
              <th className="border px-3 py-2 text-left text-xs text-slate-600 dark:text-slate-300">#</th>
              {obj.columns.map((c) => (
                <th key={c} className="border px-3 py-2 text-left text-xs text-slate-600 dark:text-slate-300">
                  {c}
                </th>
              ))}
            </tr>
          </thead>

          <tbody className="bg-white dark:bg-slate-800">
            {obj.data.map((row, i) => (
              <tr key={i} className="odd:bg-white even:bg-gray-50 dark:odd:bg-slate-800 dark:even:bg-slate-800/90 hover:bg-gray-100 dark:hover:bg-slate-700">
                <td className="border px-3 py-2">{obj.index[i]}</td>
                {row.map((v, j) => (
                  <td key={j} className="border px-3 py-2 text-center">
                    {v}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  };

  /* ------------------ HEATMAP RENDERER (mode-aware) ------------------ */
  const renderHeatmap = (mode = "paper") => {
    if (!display) return null;

    const attrs =
      mode === "paper"
        ? autoResult?.dissimilarity_matrix?.attributes || display.dissimilarity_matrix.attributes
        : autoResult?.weighted_dissimilarity_matrix?.attributes || display.dissimilarity_matrix.attributes;

    const mat =
      mode === "paper"
        ? autoResult?.dissimilarity_matrix?.matrix || display.dissimilarity_matrix.matrix
        : autoResult?.weighted_dissimilarity_matrix?.matrix || display.dissimilarity_matrix.matrix;

    const medoids = display?.medoids || [];
    const maxv = matrixMax(mat);

    return (
      <div className="overflow-auto rounded-lg border border-gray-300 dark:border-slate-700">
        <table className="min-w-max border-collapse bg-white dark:bg-slate-800 text-sm">
          <thead>
            <tr>
              <th className="px-3 py-2 border bg-gray-50 dark:bg-slate-700 text-left text-xs sticky left-0">Attr</th>
              {attrs.map((a) => {
                const isMed = medoids.includes(a);
                return (
                  <th
                    key={a}
                    className={`px-3 py-2 border text-center text-xs ${isMed ? "font-bold" : ""}`}
                    style={{
                      background: isMed ? "rgba(37,99,235,0.08)" : undefined,
                      color: isMed ? "#174ea6" : undefined,
                    }}
                  >
                    {a}
                  </th>
                );
              })}
            </tr>
          </thead>

          <tbody>
            {mat.map((row, i) => {
              const rowAttr = attrs[i];
              const rowIsMed = medoids.includes(rowAttr);
              return (
                <tr key={i} className="odd:bg-white even:bg-gray-50 dark:odd:bg-slate-800 dark:even:bg-slate-800/90">
                  <td
                    className={`sticky left-0 px-3 py-2 border font-medium ${rowIsMed ? "font-bold" : ""}`}
                    style={{
                      background: rowIsMed ? "rgba(37,99,235,0.06)" : undefined,
                      color: rowIsMed ? "#174ea6" : undefined,
                    }}
                  >
                    {rowAttr}
                  </td>

                  {row.map((v, j) => {
                    const colAttr = attrs[j];
                    const colIsMed = medoids.includes(colAttr);
                    const isDiag = rowAttr === colAttr && rowIsMed;

                    let bg = heatColor(v, maxv);
                    if (isDiag) {
                      bg = "#facc15";
                    } else if (rowIsMed || colIsMed) {
                      bg = "#fef3c7";
                    }

                    const textColor = isDiag || rowIsMed || colIsMed ? "#065f46" : (darkMode ? "#e6eefb" : "#0b1220");

                    return (
                      <td
                        key={j}
                        className="px-3 py-2 border text-center"
                        style={{
                          background: bg,
                          fontWeight: isDiag ? 800 : 600,
                          color: textColor,
                          borderLeft: "1px solid rgba(15,23,42,0.04)",
                        }}
                      >
                        <div style={{ display: "inline-block" }}>
                          <span>{v}</span>
                        </div>
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    );
  };

  /* ------------------ END PART 1 ------------------ */
 // --------------------------
// App.jsx — PART 2 of 2
// --------------------------

  /* ------------------ DISTANCE TABLE ------------------ */
  const renderDistanceTable = (mode = "paper") => {
    if (!display) return null;

    const arr = display.distances_to_medoids;
    const medoids = display.medoids;

    return (
      <div className="overflow-auto border border-gray-300 rounded-lg bg-white p-2">
        <table className="min-w-max text-sm">
          <thead className="bg-gray-50">
            <tr>
              <th className="border px-3 py-2 text-left text-xs">Attribute</th>
              {medoids.map((m) => (
                <th key={m} className="border px-3 py-2 text-xs text-sky-700 font-semibold">
                  {m}
                </th>
              ))}
            </tr>
          </thead>

          <tbody>
            {arr.map((r) => (
              <tr key={r.attribute} className="hover:bg-gray-50">
                <td className="border px-3 py-2 font-medium">{r.attribute}</td>
                {medoids.map((m) => (
                  <td key={m} className="border px-3 py-2 text-center">
                    {r.to_medoids[m]}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  };

  /* ------------------ ASSIGNED BARS ------------------ */
  const renderAssignedBars = () => {
    if (!display) return null;

    const assigned = display.assigned_distances;
    const maxV = Math.max(...assigned.map((a) => a.distance));

    return (
      <div>
        {assigned.map((a) => (
          <div key={a.attribute} className="mb-3">
            <div className="flex justify-between text-sm mb-1">
              <div>{a.attribute} → {a.assigned_medoid}</div>
              <div className="font-semibold">{a.distance}</div>
            </div>

            <div className="w-full h-3 bg-gray-100 rounded overflow-hidden">
              <motion.div
                initial={{ width: 0 }}
                animate={{ width: `${(a.distance / maxV) * 100}%` }}
                transition={{ duration: 0.5 }}
                className="h-3 rounded bg-gradient-to-r from-sky-500 to-indigo-600"
              />
            </div>
          </div>
        ))}
      </div>
    );
  };

  /* ------------------ FLOW TAB ------------------ */
  const renderFlow = () => {
    return (
      <div className="p-4 rounded-lg border border-gray-200 bg-white dark:bg-slate-800/60">
        <h3 className="text-sm font-semibold mb-3">Algorithm Flow</h3>

        <div className="space-y-2">
          {flowSteps.map((step, i) => (
            <div key={i} className="flex items-center gap-3">
              <div
                className={`w-7 h-7 flex items-center justify-center rounded-full text-sm font-semibold ${
                  i === flowIndex
                    ? "bg-sky-600 text-white"
                    : i < flowIndex
                    ? "bg-green-600 text-white"
                    : "bg-gray-200 dark:bg-slate-700 text-slate-600"
                }`}
              >
                {i + 1}
              </div>
              <div
                className={`text-sm ${
                  i === flowIndex
                    ? "font-semibold text-slate-900 dark:text-white"
                    : "text-slate-500 dark:text-slate-300"
                }`}
              >
                {step}
              </div>
            </div>
          ))}
        </div>

        <div className="mt-4 text-sm font-semibold">
          Final DC:{" "}
          {display
            ? display.mode === "weighted"
              ? display.dc.toFixed(2)
              : display.dc
            : "-"}
        </div>

        <div className="flex gap-2 mt-3">
          <button
            onClick={() => {
              setFlowIndex(0);
              setFlowPlaying(true);
            }}
            className="px-3 py-1 rounded bg-sky-600 text-white text-sm"
          >
            Play
          </button>
          <button
            onClick={() => {
              setFlowPlaying(false);
              setFlowIndex(0);
            }}
            className="px-3 py-1 rounded bg-gray-200 dark:bg-slate-700 text-sm"
          >
            Reset
          </button>
        </div>
      </div>
    );
  };

  /* ============================================================
     ====================== FINAL UI LAYOUT =======================
     ============================================================ */
  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-white transition-all">

      {/* ------------------- TOP NAV ------------------- */}
      <header className="w-full border-b border-gray-200 dark:border-slate-800 bg-white dark:bg-slate-900/60">
        <div className="max-w-7xl mx-auto px-6 py-3 flex items-center justify-between">

          <div className="flex items-center gap-3">
            <div className="w-10 h-10 flex items-center justify-center rounded-md bg-sky-600 text-white font-semibold">
              VF
            </div>
            <div>
              <div className="text-base font-semibold">Vertical Fragmentation</div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                using K-Medoid in Distributed Database 
              </div>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <span className="text-sm">
              Selected: {display ? display.medoids.join(", ") : "-"}
            </span>

            <label className="flex items-center gap-2 bg-gray-100 dark:bg-slate-800 px-3 py-1 rounded">
              <span className="text-sm">Dark</span>
              <input
                type="checkbox"
                checked={darkMode}
                onChange={() => setDarkMode((d) => !d)}
                className="h-4 w-8"
              />
            </label>
          </div>

        </div>
      </header>

      {/* ------------------- MAIN CONTENT GRID ------------------- */}
      <main className="max-w-7xl mx-auto px-6 py-8">
        <div className="grid grid-cols-12 gap-6">

          {/* ------------------- SIDEBAR ------------------- */}
          <aside className="col-span-3">
            <div className="sticky top-6 space-y-6">

              {/* Controls */}
              <div className="p-4 rounded-lg bg-white dark:bg-slate-800 border border-gray-200 dark:border-slate-700">
                <h4 className="text-sm font-semibold mb-2">Controls</h4>

                {/* Upload AUM */}
                <label className="text-xs">Upload AUM (CSV)</label>
                <input
                  type="file"
                  accept=".csv"
                  onChange={(e) => setFile(e.target.files[0])}
                  className="mt-2 w-full text-sm"
                />

                <button
                  onClick={uploadFile}
                  className="mt-3 w-full px-3 py-2 bg-sky-600 text-white rounded text-sm"
                >
                  Upload AUM
                </button>

                {/* Upload Frequency */}
                <label className="text-xs mt-4 block">Upload Frequency CSV</label>
                <input
                  type="file"
                  accept=".csv"
                  onChange={(e) => handleFrequencyFile(e.target.files[0])}
                  className="mt-2 w-full text-sm"
                />

                {/* K value */}
                <label className="text-xs mt-4 block">K (Fragments)</label>
                <input
                  type="number"
                  min="1"
                  value={k}
                  onChange={(e) => setK(e.target.value)}
                  className="mt-2 w-full p-2 bg-white dark:bg-slate-800 border border-gray-300 dark:border-slate-700 rounded"
                />

                {/* Run */}
                <button
                  onClick={runKMedoid}
                  className="mt-4 w-full px-3 py-2 bg-emerald-600 text-white rounded text-sm"
                >
                  Run K-Medoid
                </button>
              </div>

              {/* Algorithm Toggle (A2 Outline Buttons) */}
              <div className="p-4 rounded-lg bg-white dark:bg-slate-800 border border-gray-200 dark:border-slate-700">
                <h4 className="text-sm font-semibold mb-2">Algorithm Mode</h4>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    onClick={() => setSidebarMode("paper")}
                    className={`px-3 py-2 rounded-md border text-sm ${
                      sidebarMode === "paper"
                        ? "border-sky-600 text-sky-600 font-semibold"
                        : "border-gray-400 dark:border-slate-600 hover:bg-gray-100 dark:hover:bg-slate-700"
                    }`}
                  >
                    Paper
                  </button>

                  <button
                    onClick={() => setSidebarMode("weighted")}
                    className={`px-3 py-2 rounded-md border text-sm ${
                      sidebarMode === "weighted"
                        ? "border-sky-600 text-sky-600 font-semibold"
                        : "border-gray-400 dark:border-slate-600 hover:bg-gray-100 dark:hover:bg-slate-700"
                    }`}
                  >
                    Weighted
                  </button>
                </div>
              </div>

              {/* Optimal Medoids */}
              <div className="p-4 rounded-lg bg-white dark:bg-slate-800 border border-gray-200 dark:border-slate-700">
                <h4 className="text-sm font-semibold mb-2">Optimal Medoids</h4>

                <div className="flex flex-col gap-2 max-h-60 overflow-auto">
                  {/* Show PAPER or WEIGHTED depending on toggle */}
                  {sidebarMode === "paper"
                    ? autoResult?.optimal_medoids?.map((set, idx) => (
                        <button
                          key={idx}
                          onClick={() => {
                            setSelectedOptimalIndex({ mode: "paper", idx });
                            computeDisplay(
                              autoResult.dissimilarity_matrix,
                              autoResult.optimal_medoids,
                              idx,
                              "paper"
                            );
                          }}
                          className={`px-3 py-2 rounded text-left text-sm ${
                            selectedOptimalIndex.mode === "paper" &&
                            selectedOptimalIndex.idx === idx
                              ? "bg-sky-600 text-white"
                              : "hover:bg-gray-200 dark:hover:bg-slate-700"
                          }`}
                        >
                          {set.join(", ")}{" "}
                          <span className="text-xs text-slate-500">
                            (DC={autoResult.dc})
                          </span>
                        </button>
                      ))
                    : autoResult?.weighted_optimal_medoids?.map((set, idx) => (
                        <button
                          key={idx}
                          onClick={() => {
                            setSelectedOptimalIndex({ mode: "weighted", idx });
                            computeDisplay(
                              autoResult.weighted_dissimilarity_matrix,
                              autoResult.weighted_optimal_medoids,
                              idx,
                              "weighted"
                            );
                          }}
                          className={`px-3 py-2 rounded text-left text-sm ${
                            selectedOptimalIndex.mode === "weighted" &&
                            selectedOptimalIndex.idx === idx
                              ? "bg-sky-600 text-white"
                              : "hover:bg-gray-200 dark:hover:bg-slate-700"
                          }`}
                        >
                          {set.join(", ")}{" "}
                          <span className="text-xs text-slate-500">
                            (DC={autoResult.weighted_dc?.toFixed(2)})
                          </span>
                        </button>
                      ))}
                </div>
              </div>

            </div>
          </aside>

          {/* ------------------- MAIN PANEL ------------------- */}
          <section className="col-span-9 space-y-6">

            {/* AUM + Transpose */}
            <div className="grid grid-cols-2 gap-6">
              <div className="p-4 rounded-lg bg-white dark:bg-slate-800 border border-gray-200 dark:border-slate-700">
                <h3 className="text-sm font-semibold mb-3">AUM</h3>
                {aumTable ? renderTable(aumTable) : <div className="text-sm">Upload AUM to preview</div>}
              </div>

              <div className="p-4 rounded-lg bg-white dark:bg-slate-800 border border-gray-200 dark:border-slate-700">
                <h3 className="text-sm font-semibold mb-3">Transpose</h3>
                {transpose ? renderTable(transpose) : <div className="text-sm">Transpose preview</div>}
              </div>
            </div>

            {/* Tabs: Matrix / Clusters / Distances / Flow */}
            <div className="p-4 rounded-lg bg-white dark:bg-slate-800 border border-gray-200 dark:border-slate-700">
              <div className="flex items-center gap-2 mb-3">
                <EnterpriseTab active={activeTab === "matrix"} onClick={() => setActiveTab("matrix")}>Matrix</EnterpriseTab>
                <EnterpriseTab active={activeTab === "clusters"} onClick={() => setActiveTab("clusters")}>Clusters</EnterpriseTab>
                <EnterpriseTab active={activeTab === "distances"} onClick={() => setActiveTab("distances")}>Distances</EnterpriseTab>
                <EnterpriseTab active={activeTab === "flow"} onClick={() => setActiveTab("flow")}>Flow</EnterpriseTab>
              </div>

              <AnimatePresence mode="wait">
                {activeTab === "matrix" && (
                  <motion.div key="m" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
                    {renderHeatmap(sidebarMode)}
                  </motion.div>
                )}

                {activeTab === "clusters" && (
                  <motion.div key="c" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
                    {display ? (
                      <div className="grid grid-cols-2 gap-4">
                        <div>
                          <h4 className="text-sm font-semibold mb-2">Clusters</h4>
                          <div className="space-y-3">
                            {Object.entries(display.clusters).map(([m, members]) => (
                              <div key={m} className="p-3 rounded-lg border bg-white dark:bg-slate-800 border-gray-200 dark:border-slate-700">
                                <div className="font-semibold text-sky-700">{m}</div>
                                <div className="text-sm mt-1">{members.join(", ") || "-"}</div>
                              </div>
                            ))}
                          </div>
                        </div>

                        <div>
                          <h4 className="text-sm font-semibold mb-2">Assigned Distances</h4>
                          {renderAssignedBars()}
                        </div>
                      </div>
                    ) : (
                      <div className="text-sm">No data</div>
                    )}
                  </motion.div>
                )}

                {activeTab === "distances" && (
                  <motion.div key="d" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
                    {renderDistanceTable(sidebarMode)}
                  </motion.div>
                )}

                {activeTab === "flow" && (
                  <motion.div key="f" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
                    {renderFlow()}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

          </section>
        </div>

        {/* Footer */}
        <footer className="mt-8 text-center text-xs text-slate-500 dark:text-slate-400">
        </footer>

      </main>
    </div>
  );
}
