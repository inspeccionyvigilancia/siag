let currentUser = null;
let appData = {};
let activeTab = "Actas Individuales";
let editingRowIndex = null;
let hasExecutedSearch = false;
let currentFilteredRecords = [];

document.addEventListener("DOMContentLoaded", async () => {
  const rawUser = sessionStorage.getItem("siag_user");
  if (!rawUser) {
    window.location.href = "index.html";
    return;
  }
  currentUser = JSON.parse(rawUser);

  document.getElementById("userBadge").textContent = `${currentUser.nombre} | ${currentUser.rol}`;

  document.getElementById("btnLogout").addEventListener("click", () => {
    sessionStorage.removeItem("siag_user");
    window.location.href = "index.html";
  });

  if (currentUser.rol === "ADMINISTRADOR") {
    const tabsBar = document.getElementById("tabsBar");
    ["Usuarios", "Institucion", "Municipio"].forEach(tabName => {
      const btn = document.createElement("button");
      btn.className = "tab-btn";
      btn.dataset.tab = tabName;
      btn.textContent = tabName;
      tabsBar.appendChild(btn);
    });
  }

  document.getElementById("tabsBar").addEventListener("click", (e) => {
    if (!e.target.classList.contains("tab-btn")) return;
    document.querySelectorAll(".tab-btn").forEach(b => b.classList.remove("active"));
    e.target.classList.add("active");
    activeTab = e.target.dataset.tab;
    hasExecutedSearch = false;
    currentFilteredRecords = [];
    renderWorkspace();
  });

  // Permitir ejecutar consulta al presionar Enter en el buscador superior o en los filtros
  document.getElementById("searchInput").addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      ejecutarConsulta();
    }
  });

  document.getElementById("searchFilters").addEventListener("keydown", (e) => {
    if (e.key === "Enter" && e.target.tagName === "INPUT") {
      e.preventDefault();
      ejecutarConsulta();
    }
  });

  await loadAllData(false);
});

function normalizeHeaderJs(h) {
  return String(h || "")
    .trim()
    .toUpperCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

function normalizeSearchText(str) {
  return String(str || "")
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

function isDateHeader(normH) {
  return normH === "FECHA" || normH.includes("FECHA");
}

function isInstitucionHeader(normH) {
  return ["INSTITUCION", "NOMBRE INSTITUCION", "NOMBRE DE LA INSTITUCION", "ESTABLECIMIENTO"].includes(normH);
}

function toInputDateValue(val) {
  const s = String(val || "").trim();
  if (!s) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;

  const match = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  if (match) {
    const day = match[1].padStart(2, "0");
    const month = match[2].padStart(2, "0");
    const year = match[3];
    return `${year}-${month}-${day}`;
  }
  return "";
}

function normalizeComparableValue(val) {
  const s = String(val || "").trim();
  const isoDate = toInputDateValue(s);
  return (isoDate || s).toUpperCase();
}

function openDatePicker(inputId) {
  const el = document.getElementById(inputId);
  if (!el) return;
  el.focus();
  if (typeof el.showPicker === "function") {
    try {
      el.showPicker();
    } catch (err) {
      // Fallback si el navegador restringe showPicker
    }
  }
}

function getActaGeneralNumber(rec) {
  if (!rec) return "";
  for (const key of Object.keys(rec)) {
    const norm = normalizeHeaderJs(key);
    if (["NUMERO DE ACTA", "NUMERO ACTA", "NO. ACTA", "NUM_ACTA", "ACTA"].includes(norm)) {
      return String(rec[key] || "").trim();
    }
  }
  return "";
}

// Catálogo relacional 1 a muchos desde la pestaña Institucion (CODDANE -> INSTITUCIÓN y MUNICIPIO)
function getInstitucionesCatalog() {
  const instSheet = appData["Institucion"];
  if (!instSheet || !instSheet.headers || !instSheet.records) return [];

  const headers = instSheet.headers;
  const normHeaders = headers.map(normalizeHeaderJs);

  const daneIdx = normHeaders.findIndex(h => h === "CODDANE" || h === "CODIGO DANE");
  const munIdx = normHeaders.findIndex(h => h === "MUNICIPIO");
  let instIdx = normHeaders.findIndex(h =>
    ["INSTITUCION", "NOMBRE INSTITUCION", "NOMBRE DE LA INSTITUCION", "ESTABLECIMIENTO", "NOMBRE"].includes(h)
  );
  if (instIdx === -1) {
    instIdx = normHeaders.findIndex((_, idx) => idx !== daneIdx && idx !== munIdx);
  }

  if (daneIdx === -1 || instIdx === -1) return [];

  const map = new Map();
  instSheet.records.forEach(rec => {
    const coddane = String(rec[headers[daneIdx]] || "").trim();
    const institucion = String(rec[headers[instIdx]] || "").trim();
    const municipio = munIdx >= 0 ? String(rec[headers[munIdx]] || "").trim() : "";
    if (coddane) {
      map.set(coddane.toUpperCase(), { coddane, institucion, municipio });
    }
  });

  return Array.from(map.values());
}

function findInstitucionByDane(coddane) {
  const key = String(coddane || "").trim().toUpperCase();
  if (!key) return null;
  return getInstitucionesCatalog().find(item => item.coddane.toUpperCase() === key) || null;
}

function findInstitucionByName(name) {
  const key = normalizeHeaderJs(name);
  if (!key) return null;
  return getInstitucionesCatalog().find(item => normalizeHeaderJs(item.institucion) === key) || null;
}

async function postApi(payload) {
  const loader = document.getElementById("loader");
  loader.classList.add("active");
  try {
    const res = await fetch(API_URL, {
      method: "POST",
      redirect: "follow",
      body: JSON.stringify(payload)
    });
    const text = await res.text();
    return JSON.parse(text);
  } finally {
    loader.classList.remove("active");
  }
}

async function loadAllData(keepSearch = false) {
  const statusEl = document.getElementById("systemStatus");
  statusEl.textContent = "⏳ Cargando datos de validación del sistema...";

  const resp = await postApi({
    action: "getData",
    rol: currentUser.rol,
    usuarioNombre: currentUser.nombre
  });

  if (resp.success) {
    appData = resp.data;
    statusEl.textContent = "✅ Datos de validación cargados correctamente.";
    renderWorkspace(keepSearch);
  } else {
    statusEl.textContent = "⚠️ Error al cargar datos: " + resp.message;
  }
}

function renderWorkspace(keepSearch = false) {
  if (!keepSearch) {
    document.getElementById("searchInput").value = "";
  }
  renderSearchFilters();
  renderRoleButtons();

  if (keepSearch && hasExecutedSearch) {
    ejecutarConsulta(true);
  } else {
    hasExecutedSearch = false;
    currentFilteredRecords = [];
    document.getElementById("emptyStateBox").classList.remove("hidden");
    document.getElementById("tableWrapper").classList.add("hidden");
    document.getElementById("recordCounter").textContent = "Sin consulta ejecutada";
  }
}

function renderSearchFilters() {
  const container = document.getElementById("searchFilters");
  const isAdmin = currentUser.rol === "ADMINISTRADOR";

  if (activeTab === "Actas Individuales" && isAdmin) {
    const municipios = (appData["Municipio"]?.records || []).map(r => r.MUNICIPIO).filter(Boolean);
    container.innerHTML = `
      <div class="form-group" style="margin:0;">
        <label>Municipio</label>
        <select id="filterMunicipio" class="form-control">
          <option value="">Todos los municipios</option>
          ${municipios.map(m => `<option value="${escapeHtml(m)}">${escapeHtml(m)}</option>`).join("")}
        </select>
      </div>
      <div class="form-group" style="margin:0;">
        <label>Número de Documento</label>
        <input type="text" id="filterDocumento" class="form-control" placeholder="Ej: 10276189">
      </div>
      <div class="form-group" style="margin:0;">
        <label>Nombre / No. Acta / Institución</label>
        <input type="text" id="filterGeneral" class="form-control" placeholder="Ej: Nombre o No. Acta">
      </div>
      <div class="form-group" style="margin:0;">
        <button type="button" class="btn btn-primary" style="width:100%;" onclick="ejecutarConsulta()">
          🔍 Consultar Registros
        </button>
      </div>
    `;
  } else if (activeTab === "Actas Generales" && isAdmin) {
    const municipios = (appData["Municipio"]?.records || []).map(r => r.MUNICIPIO).filter(Boolean);
    container.innerHTML = `
      <div class="form-group" style="margin:0;">
        <label>Municipio</label>
        <select id="filterMunicipio" class="form-control">
          <option value="">Todos los municipios</option>
          ${municipios.map(m => `<option value="${escapeHtml(m)}">${escapeHtml(m)}</option>`).join("")}
        </select>
      </div>
      <div class="form-group" style="margin:0;">
        <label>Código DANE / Institución</label>
        <input type="text" id="filterDane" class="form-control" placeholder="Ej: 17001 o nombre institución">
      </div>
      <div class="form-group" style="margin:0;">
        <label>Número de Acta / Fecha</label>
        <input type="text" id="filterGeneral" class="form-control" placeholder="Ej: 170012019...">
      </div>
      <div class="form-group" style="margin:0;">
        <button type="button" class="btn btn-primary" style="width:100%;" onclick="ejecutarConsulta()">
          🔍 Consultar Registros
        </button>
      </div>
    `;
  } else if (activeTab === "Actas Individuales" && !isAdmin) {
    container.innerHTML = `
      <div class="form-group" style="margin:0;">
        <label>Número de Documento</label>
        <input type="text" id="filterDocumento" class="form-control" placeholder="Ej: 10276189">
      </div>
      <div class="form-group" style="margin:0;">
        <label>Nombre / No. Acta / Fecha</label>
        <input type="text" id="filterGeneral" class="form-control" placeholder="Ingrese dato a consultar...">
      </div>
      <div class="form-group" style="margin:0;">
        <button type="button" class="btn btn-primary" style="width:100%;" onclick="ejecutarConsulta()">
          🔍 Consultar Registros
        </button>
      </div>
    `;
  } else if (activeTab === "Actas Generales" && !isAdmin) {
    container.innerHTML = `
      <div class="form-group" style="margin:0;">
        <label>Número de Acta</label>
        <input type="text" id="filterGeneral" class="form-control" placeholder="Ej: 170012019...">
      </div>
      <div class="form-group" style="margin:0;">
        <label>Fecha / Año / Otro dato</label>
        <input type="text" id="filterExtra" class="form-control" placeholder="Ingrese dato a consultar...">
      </div>
      <div class="form-group" style="margin:0;">
        <button type="button" class="btn btn-primary" style="width:100%;" onclick="ejecutarConsulta()">
          🔍 Consultar Registros
        </button>
      </div>
    `;
  } else {
    container.innerHTML = `
      <div class="form-group" style="margin:0;">
        <label>Dato a consultar en ${activeTab}</label>
        <input type="text" id="filterGeneral" class="form-control" placeholder="Ingrese nombre, código o dato a buscar...">
      </div>
      <div class="form-group" style="margin:0;">
        <button type="button" class="btn btn-primary" style="width:100%;" onclick="ejecutarConsulta()">
          🔍 Consultar Registros
        </button>
      </div>
    `;
  }
}

function renderRoleButtons() {
  const box = document.getElementById("roleActionButtons");
  box.innerHTML = "";

  const canCreate =
    currentUser.rol === "ADMINISTRADOR" ||
    (currentUser.rol === "OPERADOR" &&
      (activeTab === "Actas Individuales" || activeTab === "Actas Generales"));

  if (canCreate) {
    const btnNew = document.createElement("button");
    btnNew.className = "btn btn-success";
    btnNew.textContent = `+ Nuevo Registro en ${activeTab}`;
    btnNew.onclick = () => openCrudModal(null);
    box.appendChild(btnNew);
  }

  const btnExport = document.createElement("button");
  btnExport.className = "btn btn-primary";
  btnExport.textContent = "📊 Exportar Consultados a Excel";
  btnExport.onclick = exportarConsultadosExcel;
  box.appendChild(btnExport);
}

function ejecutarConsulta(silentRefresh = false) {
  const sheetObj = appData[activeTab];
  if (!sheetObj) return;

  const fMun = normalizeSearchText(document.getElementById("filterMunicipio")?.value || "");
  const fDane = normalizeSearchText(document.getElementById("filterDane")?.value || "");
  const fDoc = normalizeSearchText(document.getElementById("filterDocumento")?.value || "");
  const fGen = normalizeSearchText(document.getElementById("filterGeneral")?.value || "");
  const fExtra = normalizeSearchText(document.getElementById("filterExtra")?.value || "");
  const topQuery = normalizeSearchText(document.getElementById("searchInput")?.value || "");

  const hasAnyCriterion = Boolean(fMun || fDane || fDoc || fGen || fExtra || topQuery);

  if (!hasAnyCriterion) {
    if (!silentRefresh) {
      alert("Por favor ingrese al menos un dato o seleccione un filtro para consultar las coincidencias.");
    }
    hasExecutedSearch = false;
    currentFilteredRecords = [];
    document.getElementById("emptyStateBox").classList.remove("hidden");
    document.getElementById("tableWrapper").classList.add("hidden");
    document.getElementById("recordCounter").textContent = "Sin consulta ejecutada";
    return;
  }

  hasExecutedSearch = true;

  currentFilteredRecords = sheetObj.records.filter(rec => {
    // 1. Filtro exacto de Municipio (si se seleccionó)
    if (fMun) {
      const recMun = normalizeSearchText(rec["MUNICIPIO"] || "");
      if (recMun !== fMun) return false;
    }

    // 2. Filtro de Número de Documento
    if (fDoc) {
      const docVal = normalizeSearchText(
        rec["NÚMERO DOCUMENTO"] || rec["NUMERO DOCUMENTO"] || rec["DOCUMENTO"] || ""
      );
      if (!docVal.includes(fDoc)) return false;
    }

    // 3. Filtro de Código DANE o Institución
    if (fDane) {
      const daneVal = normalizeSearchText(rec["CODDANE"] || "");
      const instVal = normalizeSearchText(rec["INSTITUCIÓN"] || rec["INSTITUCION"] || "");
      if (!daneVal.includes(fDane) && !instVal.includes(fDane)) return false;
    }

    // 4. Filtro general en cualquier columna del registro
    if (fGen) {
      const matchGen = sheetObj.headers.some(h =>
        normalizeSearchText(rec[h] || "").includes(fGen)
      );
      if (!matchGen) return false;
    }

    // 5. Filtro extra en cualquier columna del registro
    if (fExtra) {
      const matchExtra = sheetObj.headers.some(h =>
        normalizeSearchText(rec[h] || "").includes(fExtra)
      );
      if (!matchExtra) return false;
    }

    // 6. Filtro del buscador superior si el usuario escribió allí antes de dar clic
    if (topQuery) {
      const matchTop = sheetObj.headers.some(h =>
        normalizeSearchText(rec[h] || "").includes(topQuery)
      );
      if (!matchTop) return false;
    }

    return true;
  });

  document.getElementById("searchInput").value = "";
  renderConsultedTable();
}

function filterTable(inputId, tableId) {
  // Solo filtra dinámicamente cuando ya existe una consulta ejecutada
  if (!hasExecutedSearch) return;

  const query = normalizeSearchText(document.getElementById(inputId)?.value || "");
  const table = document.getElementById(tableId);
  if (!table) return;

  const rows = table.querySelectorAll("tbody tr");
  let visibleCount = 0;

  rows.forEach(row => {
    if (row.cells.length === 1 && row.cells[0].colSpan > 1) {
      row.style.display = "";
      return;
    }
    const text = normalizeSearchText(row.textContent);
    const match = !query || text.includes(query);
    row.style.display = match ? "" : "none";
    if (match) visibleCount++;
  });

  document.getElementById("recordCounter").textContent =
    `Registros visibles: ${visibleCount} de ${currentFilteredRecords.length} consultados`;
}

function renderConsultedTable() {
  const sheetObj = appData[activeTab];
  const thead = document.getElementById("tableHead");
  const tbody = document.getElementById("tableBody");
  const emptyBox = document.getElementById("emptyStateBox");
  const wrapper = document.getElementById("tableWrapper");

  if (!hasExecutedSearch) {
    emptyBox.classList.remove("hidden");
    wrapper.classList.add("hidden");
    return;
  }

  emptyBox.classList.add("hidden");
  wrapper.classList.remove("hidden");

  const headers = sheetObj.headers;
  thead.innerHTML = `<tr>
    ${headers.map(h => `<th>${escapeHtml(h)}</th>`).join("")}
    <th>Acciones</th>
  </tr>`;

  document.getElementById("recordCounter").textContent =
    `Coincidencias encontradas: ${currentFilteredRecords.length}`;

  if (currentFilteredRecords.length === 0) {
    tbody.innerHTML = `<tr><td colspan="${headers.length + 1}" style="text-align:center; padding:20px;">No se encontraron registros que coincidan con los datos ingresados.</td></tr>`;
    return;
  }

  const canEdit =
    currentUser.rol === "ADMINISTRADOR" ||
    (currentUser.rol === "OPERADOR" &&
      (activeTab === "Actas Individuales" || activeTab === "Actas Generales"));

  tbody.innerHTML = currentFilteredRecords.map(rec => {
    let actionBtns = "";

    if (canEdit) {
      const recJson = JSON.stringify(rec).replace(/'/g, "&#39;");
      actionBtns += `
        <button class="btn btn-primary btn-sm" onclick='openCrudModal(${recJson})'>Editar</button>
      `;
    }

    if (currentUser.rol === "ADMINISTRADOR") {
      actionBtns += `
        <button class="btn btn-danger btn-sm" onclick="deleteRecord(${rec._rowIndex})">Eliminar</button>
      `;
    }

    if (activeTab === "Actas Individuales" || activeTab === "Actas Generales") {
      const tipoCarpeta = activeTab === "Actas Individuales" ? "INDIVIDUAL" : "GENERAL";
      const actaDato =
        rec["NUMERO DE ACTA"] ||
        rec["NÚMERO DE ACTA"] ||
        rec["NUMERO ACTA"] ||
        rec["NÚMERO ACTA"] ||
        rec["RESOLUCIÓN"] ||
        rec["RESOLUCION"] ||
        "";
      const refDato = rec["NÚMERO DOCUMENTO"] || rec["NUMERO DOCUMENTO"] || rec["CODDANE"] || "";
      actionBtns += `
        <button class="btn btn-success btn-sm" onclick="consultarArchivo('${tipoCarpeta}', '${escapeAttr(actaDato)}', '${escapeAttr(refDato)}')">
          🔍 Consultar Archivo
        </button>
      `;
    }

    return `<tr>
      ${headers.map(h => `<td>${escapeHtml(rec[h] || "")}</td>`).join("")}
      <td style="white-space: nowrap;">${actionBtns}</td>
    </tr>`;
  }).join("");
}

function escapeAttr(str) {
  return String(str || "").replace(/\\/g, "\\\\").replace(/'/g, "\\'");
}

function exportarConsultadosExcel() {
  if (!hasExecutedSearch || currentFilteredRecords.length === 0) {
    alert("Primero consulte registros para poder exportar a Excel.");
    return;
  }

  const headers = appData[activeTab].headers;
  let tableHtml = `<table border="1"><thead><tr>${headers.map(h => `<th>${escapeHtml(h)}</th>`).join("")}</tr></thead><tbody>`;

  currentFilteredRecords.forEach(rec => {
    tableHtml += `<tr>${headers.map(h => `<td>${escapeHtml(rec[h] || "")}</td>`).join("")}</tr>`;
  });
  tableHtml += `</tbody></table>`;

  const blob = new Blob(
    [`\ufeff<html><head><meta charset="UTF-8"></head><body>${tableHtml}</body></html>`],
    { type: "application/vnd.ms-excel;charset=utf-8;" }
  );

  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  const fecha = new Date().toISOString().slice(0, 10);
  link.href = url;
  link.download = `SIAG_${activeTab.replace(/\s+/g, "_")}_${fecha}.xls`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

async function consultarArchivo(tipo, resolucion, referencia) {
  const resp = await postApi({
    action: "findPdf",
    tipo,
    resolucion,
    referencia
  });

  if (resp.success && resp.url) {
    window.open(resp.url, "_blank", "noopener,noreferrer");
  } else {
    alert(resp.message || "No se encontró el archivo asociado.");
  }
}

function openCrudModal(record) {
  const canEdit =
    currentUser.rol === "ADMINISTRADOR" ||
    (currentUser.rol === "OPERADOR" &&
      (activeTab === "Actas Individuales" || activeTab === "Actas Generales"));

  if (record && !canEdit) {
    alert("No tiene permisos para editar registros existentes.");
    return;
  }

  editingRowIndex = record ? record._rowIndex : null;
  const isActaTab = activeTab === "Actas Individuales" || activeTab === "Actas Generales";
  const isNewActa = !record && isActaTab;

  document.getElementById("crudModalTitle").textContent = record
    ? `Editar Registro en ${activeTab}`
    : `Nuevo Registro en ${activeTab}`;

  const pdfSection = document.getElementById("crudPdfSection");
  const pdfFileInput = document.getElementById("crudPdfFile");
  pdfFileInput.value = "";
  if (isNewActa) {
    pdfSection.classList.remove("hidden");
    pdfFileInput.required = true;
  } else {
    pdfSection.classList.add("hidden");
    pdfFileInput.required = false;
  }

  const headers = appData[activeTab].headers;
  const fieldsDiv = document.getElementById("crudFields");
  fieldsDiv.innerHTML = "";

  const catalog = getInstitucionesCatalog();
  const isOperador = currentUser.rol === "OPERADOR";
  const operadorInst = isOperador ? findInstitucionByDane(currentUser.nombre) : null;

  headers.forEach(h => {
    let val = record ? (record[h] || "") : "";
    const normH = normalizeHeaderJs(h);

    if (!record && isOperador && (normH === "CODDANE" || normH === "USUARIO")) {
      val = currentUser.nombre;
    }

    let inputHtml = `<input type="text" name="${escapeHtml(h)}" class="form-control" value="${escapeHtml(val)}" required>`;

    if (isDateHeader(normH)) {
      const dateVal = toInputDateValue(val);
      const safeId = `field_${h.replace(/[^a-zA-Z0-9]/g, "_")}`;
      inputHtml = `
        <div class="date-input-group">
          <input type="date" id="${safeId}" name="${escapeHtml(h)}" class="form-control date-control" value="${escapeHtml(dateVal)}" required>
          <button type="button" class="btn-calendar-trigger" title="Elegir fecha en el calendario" onclick="openDatePicker('${safeId}')">
            📅
          </button>
        </div>
      `;
    } else if (isActaTab && normH === "CODDANE") {
      if (isOperador) {
        inputHtml = `<input type="text" id="modalField_CODDANE" name="${escapeHtml(h)}" class="form-control" value="${escapeHtml(currentUser.nombre)}" readonly required>`;
      } else {
        const hasValInCatalog = catalog.some(c => c.coddane.toUpperCase() === String(val).trim().toUpperCase());
        const fallbackOpt = val && !hasValInCatalog
          ? `<option value="${escapeHtml(val)}" selected>${escapeHtml(val)}</option>`
          : "";
        const opts = catalog.map(c =>
          `<option value="${escapeHtml(c.coddane)}" ${c.coddane.toUpperCase() === String(val).trim().toUpperCase() ? "selected" : ""}>${escapeHtml(c.coddane)} - ${escapeHtml(c.institucion)}</option>`
        ).join("");
        inputHtml = `<select id="modalField_CODDANE" name="${escapeHtml(h)}" class="form-control" required><option value="">Seleccione Código DANE...</option>${fallbackOpt}${opts}</select>`;
      }
    } else if (isActaTab && isInstitucionHeader(normH)) {
      if (isOperador) {
        const instAuto = operadorInst ? operadorInst.institucion : val;
        inputHtml = `<input type="text" id="modalField_INSTITUCION" name="${escapeHtml(h)}" class="form-control" value="${escapeHtml(instAuto)}" readonly required>`;
      } else {
        const hasValInCatalog = catalog.some(c => normalizeHeaderJs(c.institucion) === normalizeHeaderJs(val));
        const fallbackOpt = val && !hasValInCatalog
          ? `<option value="${escapeHtml(val)}" selected>${escapeHtml(val)}</option>`
          : "";
        const opts = catalog.map(c =>
          `<option value="${escapeHtml(c.institucion)}" ${normalizeHeaderJs(c.institucion) === normalizeHeaderJs(val) ? "selected" : ""}>${escapeHtml(c.institucion)}</option>`
        ).join("");
        inputHtml = `<select id="modalField_INSTITUCION" name="${escapeHtml(h)}" class="form-control" required><option value="">Seleccione Institución...</option>${fallbackOpt}${opts}</select>`;
      }
    } else if (normH === "MUNICIPIO" && appData["Municipio"]) {
      if (isActaTab && isOperador && operadorInst && operadorInst.municipio) {
        inputHtml = `<select id="modalField_MUNICIPIO" name="${escapeHtml(h)}" class="form-control" required>
          <option value="${escapeHtml(operadorInst.municipio)}" selected>${escapeHtml(operadorInst.municipio)}</option>
        </select>`;
      } else {
        const municipiosList = appData["Municipio"].records.map(m => String(m.MUNICIPIO || "").trim()).filter(Boolean);
        const hasVal = municipiosList.some(m => m.toUpperCase() === String(val).trim().toUpperCase());
        const fallbackOpt = val && !hasVal
          ? `<option value="${escapeHtml(val)}" selected>${escapeHtml(val)}</option>`
          : "";
        const opts = municipiosList.map(m =>
          `<option value="${escapeHtml(m)}" ${m.toUpperCase() === String(val).trim().toUpperCase() ? "selected" : ""}>${escapeHtml(m)}</option>`
        ).join("");
        inputHtml = `<select id="modalField_MUNICIPIO" name="${escapeHtml(h)}" class="form-control" required><option value="">Seleccione...</option>${fallbackOpt}${opts}</select>`;
      }
    } else if (activeTab === "Actas Individuales" && normH === "NUMERO ACTA GENERAL" && appData["Actas Generales"]) {
      const actasGenerales = [...new Set(
        appData["Actas Generales"].records
          .map(r => getActaGeneralNumber(r))
          .filter(Boolean)
      )];
      const opts = actasGenerales.map(num =>
        `<option value="${escapeHtml(num)}" ${num.toUpperCase() === String(val).trim().toUpperCase() ? "selected" : ""}>${escapeHtml(num)}</option>`
      ).join("");
      inputHtml = `<select id="modalField_ACTA_GENERAL" name="${escapeHtml(h)}" class="form-control" required><option value="">Seleccione un Acta General...</option>${opts}</select>`;
    } else if (normH === "TIPO DOCUMENTO" && appData["TDocumento"]) {
      const opts = appData["TDocumento"].records.map(t =>
        `<option value="${escapeHtml(t.TIPO)}" ${String(t.TIPO).toUpperCase() === String(val).toUpperCase() ? "selected" : ""}>${escapeHtml(t.TIPO)}</option>`
      ).join("");
      inputHtml = `<select name="${escapeHtml(h)}" class="form-control" required><option value="">Seleccione...</option>${opts}</select>`;
    } else if (normH === "ROL") {
      inputHtml = `<select name="${escapeHtml(h)}" class="form-control" required>
        <option value="ADMINISTRADOR" ${val === "ADMINISTRADOR" ? "selected" : ""}>ADMINISTRADOR</option>
        <option value="OPERADOR" ${val === "OPERADOR" ? "selected" : ""}>OPERADOR</option>
      </select>`;
    } else if (normH === "ESTADO") {
      inputHtml = `<select name="${escapeHtml(h)}" class="form-control" required>
        <option value="ACTIVO" ${val === "ACTIVO" ? "selected" : ""}>ACTIVO</option>
        <option value="INACTIVO" ${val === "INACTIVO" ? "selected" : ""}>INACTIVO</option>
      </select>`;
    }

    fieldsDiv.innerHTML += `
      <div class="form-group">
        <label>${escapeHtml(h)} *</label>
        ${inputHtml}
      </div>
    `;
  });

  if (isActaTab && !isOperador) {
    bindAdminInstitucionSync(catalog);
  }

  document.getElementById("crudModal").classList.add("open");
}

// Sincronización dinámica 1 a muchos entre MUNICIPIO, CODDANE e INSTITUCIÓN para el Administrador
function bindAdminInstitucionSync(catalog) {
  const munSelect = document.getElementById("modalField_MUNICIPIO");
  const daneSelect = document.getElementById("modalField_CODDANE");
  const instSelect = document.getElementById("modalField_INSTITUCION");
  const actaGenSelect = document.getElementById("modalField_ACTA_GENERAL");

  if (!daneSelect || !instSelect) return;

  function rebuildInstitutionDropdowns(selectedMun, keepDane, keepInst) {
    const normMun = String(selectedMun || "").trim().toUpperCase();
    const filtered = normMun
      ? catalog.filter(c => !c.municipio || c.municipio.toUpperCase() === normMun)
      : catalog;

    const listToRender = filtered.length > 0 ? filtered : catalog;

    daneSelect.innerHTML = `<option value="">Seleccione Código DANE...</option>` +
      listToRender.map(c =>
        `<option value="${escapeHtml(c.coddane)}" ${c.coddane.toUpperCase() === String(keepDane || "").trim().toUpperCase() ? "selected" : ""}>${escapeHtml(c.coddane)} - ${escapeHtml(c.institucion)}</option>`
      ).join("");

    instSelect.innerHTML = `<option value="">Seleccione Institución...</option>` +
      listToRender.map(c =>
        `<option value="${escapeHtml(c.institucion)}" ${normalizeHeaderJs(c.institucion) === normalizeHeaderJs(keepInst || "") ? "selected" : ""}>${escapeHtml(c.institucion)}</option>`
      ).join("");
  }

  if (munSelect) {
    if (munSelect.value) {
      rebuildInstitutionDropdowns(munSelect.value, daneSelect.value, instSelect.value);
    }

    munSelect.addEventListener("change", () => {
      const currentInfo = findInstitucionByDane(daneSelect.value);
      const keepValid = currentInfo && (!currentInfo.municipio || currentInfo.municipio.toUpperCase() === munSelect.value.toUpperCase());
      rebuildInstitutionDropdowns(
        munSelect.value,
        keepValid ? daneSelect.value : "",
        keepValid ? instSelect.value : ""
      );
    });
  }

  daneSelect.addEventListener("change", () => {
    const info = findInstitucionByDane(daneSelect.value);
    if (!info) {
      instSelect.value = "";
      return;
    }
    if (munSelect && info.municipio && munSelect.value.toUpperCase() !== info.municipio.toUpperCase()) {
      munSelect.value = info.municipio;
      rebuildInstitutionDropdowns(info.municipio, info.coddane, info.institucion);
    } else {
      instSelect.value = info.institucion;
    }
  });

  instSelect.addEventListener("change", () => {
    const info = findInstitucionByName(instSelect.value);
    if (!info) {
      daneSelect.value = "";
      return;
    }
    if (munSelect && info.municipio && munSelect.value.toUpperCase() !== info.municipio.toUpperCase()) {
      munSelect.value = info.municipio;
      rebuildInstitutionDropdowns(info.municipio, info.coddane, info.institucion);
    } else {
      daneSelect.value = info.coddane;
    }
  });

  if (actaGenSelect && appData["Actas Generales"]) {
    actaGenSelect.addEventListener("change", () => {
      if (daneSelect.value) return;
      const selectedActa = actaGenSelect.value.trim().toUpperCase();
      if (!selectedActa) return;

      const genRec = appData["Actas Generales"].records.find(
        r => getActaGeneralNumber(r).toUpperCase() === selectedActa
      );
      if (genRec && genRec["CODDANE"]) {
        const info = findInstitucionByDane(genRec["CODDANE"]);
        if (info) {
          if (munSelect && info.municipio) {
            munSelect.value = info.municipio;
            rebuildInstitutionDropdowns(info.municipio, info.coddane, info.institucion);
          } else {
            daneSelect.value = info.coddane;
            instSelect.value = info.institucion;
          }
        }
      }
    });
  }
}

function isDuplicateLocalRecord(sheetName, record, rowIndex) {
  const sheetObj = appData[sheetName];
  if (!sheetObj || !sheetObj.records) return null;

  const headers = sheetObj.headers;
  for (const existing of sheetObj.records) {
    if (rowIndex && Number(existing._rowIndex) === Number(rowIndex)) continue;

    const allMatch = headers.every(h =>
      normalizeComparableValue(existing[h]) === normalizeComparableValue(record[h])
    );
    if (allMatch) {
      return "Este registro ya existe en el sistema. No se agregará información duplicada.";
    }
  }
  return null;
}

document.getElementById("crudForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const formData = new FormData(e.target);
  const record = {};

  for (const [k, v] of formData.entries()) {
    if (!String(v || "").trim()) {
      alert(`El campo "${k}" es obligatorio.`);
      return;
    }
    record[k] = String(v).trim();
  }

  const localDupMsg = isDuplicateLocalRecord(activeTab, record, editingRowIndex);
  if (localDupMsg) {
    alert(localDupMsg);
    return;
  }

  const isNewActa = !editingRowIndex && (activeTab === "Actas Individuales" || activeTab === "Actas Generales");
  const fileInput = document.getElementById("crudPdfFile");
  const file = fileInput.files[0];

  if (isNewActa) {
    if (!file) {
      alert("Debe adjuntar un archivo en formato .PDF para guardar el registro.");
      return;
    }
    if (file.type !== "application/pdf") {
      alert("Error: Solo se permiten archivos en formato .PDF");
      return;
    }
  }

  let pdfPayload = null;
  if (isNewActa && file) {
    const base64Data = await readFileAsBase64(file);
    pdfPayload = {
      action: "uploadPdf",
      tipo: activeTab === "Actas Individuales" ? "INDIVIDUAL" : "GENERAL",
      fileName: file.name,
      mimeType: file.type,
      base64Data
    };
  }

  const resp = await postApi({
    action: "saveRecord",
    rol: currentUser.rol,
    usuarioNombre: currentUser.nombre,
    sheetName: activeTab,
    rowIndex: editingRowIndex,
    record,
    pdfPayload
  });

  alert(resp.message);
  if (resp.success) {
    closeModal("crudModal");
    await loadAllData(true);
  }
});

function readFileAsBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(",")[1]);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

async function deleteRecord(rowIndex) {
  if (!confirm("¿Está seguro de eliminar este registro permanentemente?")) return;
  const resp = await postApi({
    action: "deleteRecord",
    rol: currentUser.rol,
    sheetName: activeTab,
    rowIndex
  });
  alert(resp.message);
  if (resp.success) await loadAllData(true);
}

function closeModal(id) {
  document.getElementById(id).classList.remove("open");
}
