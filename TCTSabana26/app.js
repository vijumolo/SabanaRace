// PDF Parse & UI Logic for Sabana Race MTB
let allParticipants = [];
let currentCategory = "ALL";

// Almacenar data cruda de los PDFs de diplomas para descarga rápida
let diplomaPdfsRaw = {
    "HOMBRES": null,
    "MUJERES": null
};

// pdf.js worker
pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/2.16.105/pdf.worker.min.js';

document.addEventListener('DOMContentLoaded', () => {
    initApp();
});

async function initApp() {
    try {
        if (typeof pdfBase64 === "undefined" || !pdfBase64) {
            throw new Error("No se encontró la data del PDF. Por favor genera pdfData.js");
        }

        // Decodificar Base64 a ArrayBuffer usando atob
        const pdfData = atob(pdfBase64);
        const uint8Array = new Uint8Array(pdfData.length);
        for (let i = 0; i < pdfData.length; i++) {
            uint8Array[i] = pdfData.charCodeAt(i);
        }

        // Cargar PDF de resultados principal
        const loadingTask = pdfjsLib.getDocument({ data: uint8Array });
        const pdf = await loadingTask.promise;

        await parsePDFToData(pdf);

        populateCategories();
        setupEventListeners();
        renderTable(allParticipants);

        document.getElementById('loader').classList.add('hidden');
        document.getElementById('app-content').classList.remove('hidden');

        // Empezar a buscar y mapear diplomas en background
        loadAndMapDiplomas();

    } catch (err) {
        console.error("Error cargando PDF:", err);
        document.getElementById('loader-text').innerHTML = `<span style="color:var(--corte)">Error leyendo el PDF local: ${err.message}</span>`;
    }
}

// Lógica de parsing de texto desde el PDF de resultados
async function parsePDFToData(pdf) {
    let currentCat = "Desconocida";

    for (let i = 1; i <= pdf.numPages; i++) {
        const page = await pdf.getPage(i);
        const textContent = await page.getTextContent();

        let pageStrings = textContent.items.map(item => item.str.trim()).filter(s => s.length > 0);

        const items = textContent.items;
        items.sort((a, b) => {
            if (Math.abs(b.transform[5] - a.transform[5]) > 2) {
                return b.transform[5] - a.transform[5];
            }
            return a.transform[4] - b.transform[4];
        });

        let lines = [];
        let currentLineY = null;
        let currentLineText = [];

        items.forEach(item => {
            const y = item.transform[5];
            const text = item.str.trim();
            if (!text) return;

            if (currentLineY === null || Math.abs(currentLineY - y) > 3) {
                if (currentLineText.length > 0) lines.push(currentLineText.join(" "));
                currentLineText = [text];
                currentLineY = y;
            } else {
                currentLineText.push(text);
            }
        });
        if (currentLineText.length > 0) lines.push(currentLineText.join(" "));

        for (let line of lines) {
            if (line.match(/^[A-Z\s]+FEMENINO|^[A-Z\s]+MASCULINO|^MASTER\s|^OPEN\s|^INFANTIL|^JUVENIL|^PREJUVENIL/i)) {
                if (!line.includes("Placa") && !line.includes("Dif.") && !line.includes("Puesto")) {
                    currentCat = line.trim();
                }
            }

            const rowRegex = /^(?:(\d+)\.\s+|([A-Z]+)\s+)?(?:(CORTE|DNF|DSQ)\s+)?(\d+)\s+(.+?)\s+(\d{1,2}:\d{2}:\d{2}|--)(.*)$/;
            const match = parseParticipantLine(line);
            if (match) {
                match.category = currentCat;
                match.diploma = null; // Se llenará luego si aplica
                allParticipants.push(match);
            }
        }
    }
}

function parseParticipantLine(line) {
    let parts = line.split(/\s+/);
    if (parts.length < 4) return null;

    let idx = 0;
    let position = "";
    let status = [];

    while (idx < parts.length) {
        if (/^\d+\.$/.test(parts[idx])) {
            position = parts[idx].replace('.', '');
            idx++;
        } else if (["CORTE", "DNF", "DSQ"].includes(parts[idx].toUpperCase())) {
            status.push(parts[idx].toUpperCase());
            idx++;
        } else {
            break;
        }
    }

    if (!position && status.length === 0) return null;

    let plate = parts[idx];
    if (!/^\d+$/.test(plate)) return null;
    idx++;

    let nameCityEndIdx = idx;
    while (nameCityEndIdx < parts.length) {
        if (/^\d{1,2}:\d{2}:\d{2}$/.test(parts[nameCityEndIdx]) || (parts[nameCityEndIdx] === "--" && nameCityEndIdx > idx + 1)) {
            break;
        }
        nameCityEndIdx++;
    }

    let nameAndCity = parts.slice(idx, nameCityEndIdx).join(" ");
    let nameParts = nameAndCity.trim().split(" ");
    let city = nameParts.length > 2 ? nameParts[nameParts.length - 1] : "";
    let name = nameParts.length > 2 ? nameParts.slice(0, nameParts.length - 1).join(" ") : nameAndCity;

    let timeRaw = parts.slice(nameCityEndIdx);
    let time = timeRaw[0] || "--";
    let diff = timeRaw[1] || "--";
    let speed = timeRaw.slice(2).join(" ") || "--";

    return {
        position: position || "-",
        status: status.join(" "),
        plate: plate,
        name: name,
        city: city,
        time: time,
        diff: diff,
        speed: speed
    };
}

// LOGICA DE DIPLOMAS
async function loadAndMapDiplomas() {
    const statusEl = document.getElementById('diplomas-status');
    const urls = {
        "HOMBRES": "Diplomas/DIPLOMA HOMBRES.pdf",
        "MUJERES": "Diplomas/DIPLOMA MUJETRES.pdf"
    };

    try {
        let pagesText = {
            "HOMBRES": [],
            "MUJERES": []
        };

        // Descargar y extraer texto de ambos PDFs
        for (const [type, url] of Object.entries(urls)) {
            const resp = await fetch(url);
            if (!resp.ok) continue;
            const arrayBuffer = await resp.arrayBuffer();
            diplomaPdfsRaw[type] = arrayBuffer;

            const pdfDoc = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;

            for (let i = 1; i <= pdfDoc.numPages; i++) {
                const page = await pdfDoc.getPage(i);
                const textContent = await page.getTextContent();
                const fullText = textContent.items.map(item => item.str).join(" ");
                pagesText[type].push(fullText);
            }
        }

        // Mapear participantes a la página
        for (let p of allParticipants) {
            p.diploma = findParticipantDiploma(p, pagesText);
        }

        // Actualizar tabla para mostrar los botones
        renderTable(allParticipants);

        statusEl.className = "diplomas-ready";
        statusEl.innerHTML = `<i class="fas fa-check-circle"></i> Diplomas cargados`;

    } catch (err) {
        console.error("Error cargando diplomas:", err);
        statusEl.className = "diplomas-error";

        let errorMsg = "No se pudieron cargar diplomas";
        if (window.location.protocol === 'file:') {
            errorMsg = "Error: Por seguridad del navegador, los PDFs no se pueden leer localmente (file://). Súbelo a internet o usa Live Server.";
        }

        statusEl.innerHTML = `<i class="fas fa-exclamation-triangle"></i> ${errorMsg}`;
    }
}

function findParticipantDiploma(participant, pagesTextMap) {
    let nameParts = participant.name.split(" ").filter(n => n.length > 2);
    let nameKeyword = nameParts.length > 0 ? nameParts[0].toUpperCase() : "";

    for (const [type, pages] of Object.entries(pagesTextMap)) {
        for (let i = 0; i < pages.length; i++) {
            const text = pages[i].toUpperCase();

            // Descartar si dice /-1
            if (text.includes("/-1") || text.includes("1/-1")) {
                continue;
            }

            // Buscar por placa
            const plateRegex = new RegExp(`\\b${participant.plate}\\b`);

            // Si encuentra la placa, o un fragmento clave del nombre
            if (plateRegex.test(text) && (nameKeyword === "" || text.includes(nameKeyword))) {
                return { type: type, pageIndex: i };
            }
        }
    }
    return null;
}

window.downloadDiploma = async function (plate) {
    const participant = allParticipants.find(p => p.plate == plate);
    if (!participant || !participant.diploma) return;

    const overlay = document.getElementById('diploma-overlay');
    overlay.classList.remove('hidden');

    try {
        const { type, pageIndex } = participant.diploma;
        const rawBuffer = diplomaPdfsRaw[type];

        if (!rawBuffer) throw new Error("Falta el PDF de origen");

        // Cargar con pdf-lib
        const { PDFDocument } = PDFLib;
        const srcDoc = await PDFDocument.load(rawBuffer);

        // Crear nuevo documento PDF y copiar la página
        const newPdf = await PDFDocument.create();
        const [copiedPage] = await newPdf.copyPages(srcDoc, [pageIndex]);
        newPdf.addPage(copiedPage);

        // Exportar a bytes
        const pdfBytes = await newPdf.save();

        // Trigger descarga
        const blob = new Blob([pdfBytes], { type: 'application/pdf' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `Diploma_${participant.name.trim().replace(/\s+/g, '_')}.pdf`;
        document.body.appendChild(a);
        a.click();

        setTimeout(() => {
            document.body.removeChild(a);
            URL.revokeObjectURL(url);
        }, 100);

    } catch (err) {
        console.error("Error al generar diploma:", err);
        alert("Ocurrió un error al generar tu diploma. Intenta nuevamente.");
    } finally {
        overlay.classList.add('hidden');
    }
}

// UI LOGIC
function populateCategories() {
    const select = document.getElementById('category-select');
    const categories = [...new Set(allParticipants.map(p => p.category))];

    categories.forEach(cat => {
        const option = document.createElement('option');
        option.value = cat;
        option.textContent = cat;
        select.appendChild(option);
    });
}

function renderTable(data) {
    const tbody = document.getElementById('results-body');
    const noResults = document.getElementById('no-results');
    const countDisplay = document.getElementById('count-display');

    tbody.innerHTML = "";

    if (data.length === 0) {
        tbody.parentElement.classList.add('hidden');
        noResults.classList.remove('hidden');
        countDisplay.textContent = "0";
        return;
    }

    tbody.parentElement.classList.remove('hidden');
    noResults.classList.add('hidden');
    countDisplay.textContent = data.length;

    data.forEach(p => {
        const tr = document.createElement('tr');

        let posClass = "";
        if (p.position == "1") posClass = "pos-1";
        else if (p.position == "2") posClass = "pos-2";
        else if (p.position == "3") posClass = "pos-3";

        let statusHtml = "";
        if (p.status) {
            let statuses = p.status.split(" ");
            statuses.forEach(s => {
                statusHtml += `<span class="badge-status">${s}</span>`;
            });
        }

        // Diploma html
        let diplomaHtml = `<span style="color:var(--text-muted); font-size:0.8rem">-</span>`;
        if (p.diploma) {
            diplomaHtml = `
                <button class="btn-download" onclick="downloadDiploma('${p.plate}')" title="Descargar Diploma">
                    <i class="fas fa-file-pdf"></i> Bajar
                </button>
            `;
        }

        tr.innerHTML = `
            <td class="${posClass}">${statusHtml} ${p.position}</td>
            <td><strong># ${p.plate}</strong></td>
            <td>${p.status.includes('DNS') ? '<del>' + p.name + '</del>' : p.name}</td>
            <td><span class="cat-badge">${p.category}</span></td>
            <td>${p.city}</td>
            <td><strong>${p.time}</strong></td>
            <td>${p.diff}</td>
            <td style="color:var(--text-muted)">${p.speed}</td>
            <td>${diplomaHtml}</td>
        `;
        tbody.appendChild(tr);
    });
}

function setupEventListeners() {
    const searchInput = document.getElementById('search-input');
    const categorySelect = document.getElementById('category-select');
    const cityInput = document.getElementById('city-input');
    const btnClear = document.getElementById('btn-clear');

    function applyFilters() {
        const term = searchInput.value.toLowerCase().replace(/#/g, '').trim();
        const cat = categorySelect.value;
        const cityTerm = cityInput.value.toLowerCase().trim();

        const filtered = allParticipants.filter(p => {
            let matchesSearch = true;
            if (term !== "") {
                const nameLower = (p.name || "").toLowerCase();
                const plateStr = (p.plate || "").toString().toLowerCase();
                const searchTerms = term.split(/\s+/);
                matchesSearch = searchTerms.every(t =>
                    nameLower.includes(t) || plateStr.includes(t)
                );
            }

            const matchesCat = cat === "ALL" || p.category === cat;
            const matchesCity = (p.city || "").toLowerCase().includes(cityTerm);

            return matchesSearch && matchesCat && matchesCity;
        });

        renderTable(filtered);
    }

    searchInput.addEventListener('input', applyFilters);
    categorySelect.addEventListener('change', applyFilters);
    cityInput.addEventListener('input', applyFilters);

    btnClear.addEventListener('click', () => {
        searchInput.value = "";
        categorySelect.value = "ALL";
        cityInput.value = "";
        applyFilters();
    });
}
