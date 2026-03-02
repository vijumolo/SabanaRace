// PDF Parse & UI Logic for Sabana Race MTB
let allParticipants = [];
let currentCategory = "ALL";

// Set worker source for PDF.js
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

        // Cargar PDF
        const loadingTask = pdfjsLib.getDocument({ data: uint8Array });
        const pdf = await loadingTask.promise;

        await parsePDFToData(pdf);

        populateCategories();
        setupEventListeners();
        renderTable(allParticipants);

        document.getElementById('loader').classList.add('hidden');
        document.getElementById('app-content').classList.remove('hidden');

    } catch (err) {
        console.error("Error cargando PDF:", err);
        document.getElementById('loader-text').innerHTML = `<span style="color:var(--corte)">Error leyendo el PDF local: ${err.message}</span>`;
    }
}

// Lógica de parsing de texto desde el PDF
async function parsePDFToData(pdf) {
    let currentCat = "Desconocida";

    for (let i = 1; i <= pdf.numPages; i++) {
        const page = await pdf.getPage(i);
        const textContent = await page.getTextContent();

        // El PDF retorna los ítems desordenados a veces, 
        // pero usualmente están ordenados de arriba a abajo por Y si agrupamos.
        // Simplificaremos iterando los strings ordenados cronológicamente como los lee.

        let pageStrings = textContent.items.map(item => item.str.trim()).filter(s => s.length > 0);
        let fullText = pageStrings.join(" "); // Joins con espacio

        // Como pdf.js a veces rompe los textos de forma extraña, vamos a utilizar la heurística de líneas.
        // Es mejor agrupar por posición Y para formar líneas reales.
        const items = textContent.items;
        items.sort((a, b) => {
            if (Math.abs(b.transform[5] - a.transform[5]) > 2) {
                return b.transform[5] - a.transform[5]; // Descending Y (De arriba a abajo)
            }
            return a.transform[4] - b.transform[4]; // Ascending X (De izquierda a derecha)
        });

        let lines = [];
        let currentLineY = null;
        let currentLineText = [];

        items.forEach(item => {
            const y = item.transform[5];
            const text = item.str.trim();
            if (!text) return;

            if (currentLineY === null || Math.abs(currentLineY - y) > 3) { // 3px tolerance
                if (currentLineText.length > 0) lines.push(currentLineText.join(" "));
                currentLineText = [text];
                currentLineY = y;
            } else {
                currentLineText.push(text);
            }
        });
        if (currentLineText.length > 0) lines.push(currentLineText.join(" "));

        // Analizar Líneas
        for (let line of lines) {
            // Detectar Categoría (Suelen estar en mayúscula y ser cabeceras)
            if (line.match(/^[A-Z\s]+FEMENINO|^[A-Z\s]+MASCULINO|^MASTER\s|^OPEN\s|^INFANTIL|^JUVENIL|^PREJUVENIL/i)) {
                // Ignore columns header parts if matched accidentally
                if (!line.includes("Placa") && !line.includes("Dif.") && !line.includes("Puesto")) {
                    currentCat = line.trim();
                }
            }

            // Detectar Fila de Participante (Ej: "1. 585 LAURA CAMILA..." ó "DNF CORTE 354 DIANA...")
            // RegEx: (Número.) or (CORTE/DNF)
            const rowRegex = /^(?:(\d+)\.\s+|([A-Z]+)\s+)?(?:(CORTE|DNF|DSQ)\s+)?(\d+)\s+(.+?)\s+(\d{1,2}:\d{2}:\d{2}|--)(.*)$/;

            // Un parser más robusto que toma "Pos. | [Status] | Placa | Nombre/Lugar | Tiempo | Dif | Vel"
            // Primero, asegurarnos de que contiene al menos una placa (número de 2-4 dígitos seguido de letras)
            const match = parseParticipantLine(line);
            if (match) {
                match.category = currentCat;
                allParticipants.push(match);
            }
        }
    }
}

// Función auxiliar para extraer datos de una línea de texto del PDF
function parseParticipantLine(line) {
    // Las líneas pueden verse así:
    // "1. 288 VIVIANA VARGAS Mosquera 4:25:46 -- 12.6 km/h"
    // "15. CORTE 442 DIANA BARBOSA Barbosa 6:13:47 +2:53:32 11.8 km/h"
    // "DNF CORTE 354 DIANA PILAR HUERTAS GALLEGO Bogotá -- -- --"

    // Buscamos la placa que suele ser un número aislado. Al principio está Puesto/Estado.
    // Separamos la línea por espacios
    let parts = line.split(/\s+/);
    if (parts.length < 4) return null;

    let idx = 0;
    let position = "";
    let status = [];

    // 1. Extraer posición y estado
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

    if (!position && status.length === 0) return null; // No es una fila válida

    // 2. Extraer Placa
    let plate = parts[idx];
    if (!/^\d+$/.test(plate)) return null; // La placa debe ser numérica
    idx++;

    // 3. Buscar Tiempo desde el final (Formato H:MM:SS o --)
    let timeIndex = -1;
    for (let i = parts.length - 1; i >= idx; i--) {
        if (/^\d{1,2}:\d{2}:\d{2}$/.test(parts[i]) || parts[i] === "--") {
            // we might have speed and diff after this, so the primary time is usually the first time format found from right to left? No, from left to right it's Time -> Diff -> Speed.
            // Let's find from left to right after the name
            break;
        }
    }
    // Let's find Time going left to right to separate Name+City from Time+Diff+Speed
    let nameCityEndIdx = idx;
    while (nameCityEndIdx < parts.length) {
        if (/^\d{1,2}:\d{2}:\d{2}$/.test(parts[nameCityEndIdx]) || (parts[nameCityEndIdx] === "--" && nameCityEndIdx > idx + 1)) {
            break;
        }
        nameCityEndIdx++;
    }

    // Name and City are between idx and nameCityEndIdx
    let nameAndCity = parts.slice(idx, nameCityEndIdx).join(" ");

    // Ciudad suele ser la última palabra solitaria, a menos que sean 2 palabras. Asumiremos la última palabra o si tiene coma, etc.
    // Una herrramienta simple es tomar la ultima palabra como ciudad si no hay una lista de ciudades conocida.
    let nameParts = nameAndCity.trim().split(" ");
    let city = nameParts.length > 2 ? nameParts[nameParts.length - 1] : "";
    let name = nameParts.length > 2 ? nameParts.slice(0, nameParts.length - 1).join(" ") : nameAndCity;

    // Remaining parts are Time, Gap, Speed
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

        // Formatear Posición
        let posClass = "";
        if (p.position == "1") posClass = "pos-1";
        else if (p.position == "2") posClass = "pos-2";
        else if (p.position == "3") posClass = "pos-3";

        // Formatear Estado
        let statusHtml = "";
        if (p.status) {
            let statuses = p.status.split(" ");
            statuses.forEach(s => {
                statusHtml += `<span class="badge-status">${s}</span>`;
            });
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
            // Evaluamos la búsqueda principal (Nombre o Placa)
            let matchesSearch = true;
            if (term !== "") {
                const nameLower = (p.name || "").toLowerCase();
                const plateStr = (p.plate || "").toString().toLowerCase();

                // Dividimos el término de búsqueda por espacios para permitir búsquedas cruzadas (ej: "Juan 123" o "Perez Juan")
                const searchTerms = term.split(/\s+/);

                // Todos los fragmentos buscados deben estar en el nombre o coincidir con la placa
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
