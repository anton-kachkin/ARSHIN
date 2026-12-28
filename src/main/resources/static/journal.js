"use strict";

const byId = id => document.getElementById(id);
const form = byId("entry");
const fields = form.elements;
const filters = byId("filters");
const api = "/api/verifications";
let page = 0;
let listRequest;
let typeRequest;
let selectedType;
let suggestedDocument = "";
let knownTypes = [];
let identity;
let dirty = false;
let saving = false;
let toastTimer;

function debounce(callback) {
    let timer;
    return () => {
        clearTimeout(timer);
        timer = setTimeout(callback, 250);
    };
}

function displayDate(date) {
    return date ? date.split("-").reverse().join(".") : "—";
}

function today() {
    const date = new Date();
    date.setMinutes(date.getMinutes() - date.getTimezoneOffset());
    return date.toISOString().slice(0, 10);
}

function notify(message) {
    clearTimeout(toastTimer);
    byId("toast").textContent = message;
    byId("toast").hidden = false;
    toastTimer = setTimeout(() => byId("toast").hidden = true, 3200);
}

function rowFor(data) {
    const row = document.createElement("tr");
    const cell = text => {
        const td = row.insertCell();
        td.textContent = text;
        return td;
    };
    cell(displayDate(data.verifiedOn));
    const device = cell(data.title || data.modification);
    const detail = document.createElement("small");
    detail.textContent = [data.typeNumber, data.title && data.modification].filter(Boolean).join(" · ");
    device.append(detail);
    cell(data.number);
    cell(data.kind === 1 ? "Первичная" : "Периодическая");
    cell(data.metrologist);
    const badge = document.createElement("span");
    badge.className = data.suitable ? "badge" : "badge fail";
    badge.textContent = data.suitable ? "Пригодно" : "Непригодно";
    cell("").append(badge);
    cell(data.primaryOnly ? "Бессрочно" : displayDate(data.validUntil));
    const actions = cell("");
    for (const [icon, title] of [["edit", "Редактировать"], ["copy", "Создать по образцу"]]) {
        const button = document.createElement("button");
        button.title = title;
        button.setAttribute("aria-label", title + " · " + data.number);
        button.innerHTML = '<svg><use href="#' + icon + '"/></svg>';
        button.onclick = () => openForm(data, icon === "copy");
        actions.append(button);
    }
    return row;
}

function showEmpty(title, text, label, action) {
    byId("emptyTitle").textContent = title;
    byId("emptyText").textContent = text;
    byId("emptyAction").textContent = label;
    byId("emptyAction").onclick = action;
    byId("empty").hidden = false;
}

async function loadList() {
    listRequest?.abort();
    listRequest = new AbortController();
    const query = new URLSearchParams(new FormData(filters));
    const filtered = [...query.values()].some(Boolean);
    byId("resetFilters").hidden = !filtered;
    query.set("page", page);
    byId("counter").textContent = "Загрузка…";
    byId("next").disabled = byId("prev").disabled = true;
    byId("empty").hidden = true;
    try {
        const response = await fetch(api + "?" + query, {signal: listRequest.signal});
        if (!response.ok) throw new Error();
        const {entries, total, pageSize} = await response.json();
        byId("rows").replaceChildren(...entries.map(rowFor));
        if (!entries.length) {
            if (filtered) {
                showEmpty("Совпадений нет", "Измените запрос или параметры отбора.", "Сбросить фильтры", () => filters.reset());
            } else {
                showEmpty("В журнале пока нет поверок", "Добавьте первую поверку, чтобы сохранить данные прибора и результат.",
                    "Создать первую запись", () => openForm());
            }
        }
        byId("counter").textContent = total ? (page * pageSize + 1) + "–" + (page * pageSize + entries.length) + " из " + total : "Всего записей: 0";
        byId("prev").disabled = page === 0;
        byId("next").disabled = (page + 1) * pageSize >= total;
    } catch (error) {
        if (error.name === "AbortError") return;
        byId("rows").replaceChildren();
        byId("counter").textContent = "";
        showEmpty("Не удалось загрузить журнал", "Проверьте подключение к приложению.", "Повторить", loadList);
    }
}

function addEquipment(type, data = {}) {
    const box = byId(type + "Template").content.firstElementChild.cloneNode(true);
    for (const input of box.querySelectorAll("[data-field]")) {
        input.value = data[input.dataset.field] ?? input.value;
    }
    box.querySelector("button").onclick = () => {
        box.remove();
        dirty = true;
    };
    byId(type + "s").append(box);
    return box;
}

function collectEquipment(id) {
    return [...byId(id).children].map(box => {
        const result = {};
        for (const field of box.querySelectorAll("[data-field]")) {
            result[field.dataset.field] = field.type === "number" ? field.valueAsNumber : field.value.trim();
        }
        return result;
    });
}

function updateResult() {
    for (const [id, value] of [["positive", "true"], ["negative", "false"]]) {
        const section = byId(id);
        section.hidden = section.disabled = fields.suitable.value !== value;
    }
    const primary = fields.kind.value === "1";
    byId("primaryOption").hidden = !primary;
    if (!primary) fields.primaryOnly.checked = false;
    fields.validUntil.disabled = fields.months.disabled = fields.primaryOnly.checked;
    fields.validUntil.min = fields.verifiedOn.value;
    updateHint();
}

function proposedDate() {
    const months = fields.months.valueAsNumber;
    if (!fields.verifiedOn.value || !Number.isInteger(months) || months < 1 || months > 120000) return "";
    const date = new Date(fields.verifiedOn.value + "T00:00:00Z");
    const day = date.getUTCDate();
    date.setUTCMonth(date.getUTCMonth() + months);
    if (date.getUTCDate() !== day || date.getUTCFullYear() > 9999) return "";
    date.setUTCDate(day - 1);
    return date.toISOString().slice(0, 10);
}

function updateHint() {
    const date = proposedDate();
    let text = "Введите МПИ для расчёта срока или укажите дату вручную.";
    if (fields.primaryOnly.checked) text = "Срок действия бессрочный.";
    else if (date) text = "По МПИ — до " + displayDate(date) + " включительно. Дату можно изменить.";
    else if (fields.months.value) text = "Проверьте дату вручную. Для этого интервала автоматический расчёт недоступен.";
    byId("intervalHint").textContent = text;
}

function calculate() {
    fields.validUntil.value = proposedDate();
    updateHint();
}

function options(id, items) {
    byId(id).replaceChildren(...items.map(item => new Option(item.label || "", item.value)));
}

function chooseMethod(method, explicit = false) {
    const info = byId("methodInfo");
    info.replaceChildren();
    const generic = /^методик[аи] поверки$/i.test(method?.title?.trim());
    const name = method?.localLabel || method?.dec_num || (generic ? "" : method?.title) || "";
    if (explicit || !fields.document.value || fields.document.value === suggestedDocument) {
        fields.document.value = name.length <= 128 ? name : "";
        fields.document.setCustomValidity("");
    }
    suggestedDocument = name;
    if (method) {
        info.append([method.title, method.parameter].filter(Boolean).join(" · "));
        if (!name || name.length > 128) info.append(" Укажите обозначение вручную или сохраните его в справочнике.");
        if (/^https:\/\//i.test(method.doc_url)) {
            const link = document.createElement("a");
            link.href = method.doc_url;
            link.target = "_blank";
            link.rel = "noopener noreferrer";
            link.textContent = "Открыть методику";
            info.append(" ", link);
        }
    }
    info.hidden = !method;
}

function refreshRegistryValues() {
    const date = fields.verifiedOn.value;
    const active = item => date && (!item.valid_from || date >= item.valid_from) && (!item.valid_to || date <= item.valid_to);
    const intervals = (selectedType.mpi || []).filter(active);
    options("intervals", intervals.map(item => ({value:item.mpi, label:item.parameter})));
    const methods = (selectedType.meth || []).filter(active);
    const select = byId("methods");
    select.replaceChildren(new Option("Выберите методику", ""));
    methods.forEach((item, index) => select.add(new Option(
        [item.localLabel || item.dec_num, item.title, item.parameter].filter(Boolean).join(" · "), index)));
    const automatic = methods.length === 1 && !methods[0].parameter && !selectedType.stale;
    byId("methodChoice").hidden = methods.length === 0;
    select.value = automatic ? "0" : "";
    chooseMethod(automatic ? methods[0] : null);
    select.onchange = () => {
        chooseMethod(methods[select.value], true);
        dirty = true;
    };
    const interval = intervals.length === 1 && !intervals[0].parameter ? intervals[0].mpi : null;
    if (selectedType.stale) {
        lookupMessage("Не удалось обновить справочник. Проверьте методику и МПИ вручную.");
        return;
    }
    const prevMonths = fields.months.value;
    fields.months.value = interval || "";
    if (prevMonths !== fields.months.value || !fields.validUntil.value) calculate();
    const message = ["Проверено " + new Date(selectedType.checkedAt).toLocaleDateString("ru-RU")];
    if (interval) message.push("МПИ " + interval + " мес.");
    else message.push("Уточните МПИ вручную", ...intervals.map(item => item.mpi + " мес. " + (item.parameter || "")));
    if (!methods.length) message.push("Методика на эту дату отсутствует");
    else if (!automatic) message.push("Выберите методику в разделе «Поверка»");
    lookupMessage(message.join(" · "));
}

function lookupMessage(text) {
    byId("lookupStatus").textContent = text;
    byId("lookupStatus").hidden = !text;
}

function forgetType() {
    typeRequest?.abort();
    selectedType = null;
    lookupMessage("");
    chooseMethod(null);
    byId("methodChoice").hidden = true;
    for (const id of ["methods", "intervals", "mods"]) options(id, []);
}

byId("lookup").onclick = async () => {
    if (!fields.typeNumber.reportValidity()) return;
    forgetType();
    typeRequest = new AbortController();
    lookupMessage("Поиск в справочнике и тестовом Аршине…");
    try {
        const response = await fetch("/api/type?number=" + encodeURIComponent(fields.typeNumber.value.trim()), {signal:typeRequest.signal});
        if (response.status === 404) {
            lookupMessage("Однозначного совпадения нет. Проверьте номер или заполните поля вручную.");
            return;
        }
        if (!response.ok) throw new Error();
        selectedType = await response.json();
        fields.title.value = selectedType.general.title || "";
        options("mods", (selectedType.general.modification || []).map(value => ({value})));
        refreshRegistryValues();
        dirty = true;
    } catch (error) {
        if (error.name !== "AbortError") lookupMessage("Тестовый Аршин недоступен. Можно заполнить данные вручную.");
    }
};

function openForm(data = {}, copy = false) {
    byId("toast").hidden = true;
    forgetType();
    form.reset();
    fetch("/api/types").then(response => response.json()).then(cards => {
        knownTypes = cards.map(card => ({
            value:card.general.number,
            label:[card.general.title, ...(card.general.notation || [])].join(" · ")
        }));
        options("knownTypes", knownTypes);
    }).catch(() => lookupMessage("Справочник недоступен. Заполните поля вручную."));
    identity = copy || !data.id ? {id:crypto.randomUUID(), revision:0} : {id:data.id, revision:data.revision};
    for (const [key, value] of Object.entries(data)) {
        const field = fields.namedItem(key);
        if (!field || value == null) continue;
        if (field.type === "checkbox") field.checked = value;
        else field.value = String(value);
    }
    if (!identity.revision) fields.verifiedOn.value = today();
    if (copy) {
        for (const name of ["number","sticker","reasons","notes","validUntil"]) fields[name].value = "";
        for (const name of ["signPass","signMi"]) fields[name].checked = false;
        for (const radio of fields.suitable) radio.checked = false;
        calculate();
    }
    byId("samples").replaceChildren();
    byId("instruments").replaceChildren();
    for (const item of data.samples || []) addEquipment("sample", item);
    for (const item of data.instruments || []) addEquipment("instrument", item);
    for (const field of form.querySelectorAll("input,textarea")) field.setCustomValidity("");
    updateResult();
    dirty = copy;
    byId("feedback").textContent = "";
    byId("formTitle").textContent = identity.revision ? "Редактирование поверки" : "Новая поверка";
    byId("listView").hidden = true;
    byId("editor").hidden = false;
    window.scrollTo(0, 0);
    highlightSection();
}

function showList() {
    if (saving || (dirty && !confirm("Выйти из формы и потерять несохранённые изменения?"))) return;
    forgetType();
    dirty = false;
    byId("editor").hidden = true;
    byId("listView").hidden = false;
    window.scrollTo(0, 0);
    loadList();
}

function readEntry() {
    const entry = {...identity};
    for (const [name, value] of new FormData(form)) entry[name] = value.trim();
    entry.kind = Number(entry.kind);
    entry.year = Number(entry.year) || null;
    entry.calibration = fields.calibration.checked;
    entry.suitable = entry.suitable === "true";
    entry.primaryOnly = entry.suitable && fields.primaryOnly.checked;
    if (entry.suitable) {
        entry.signPass = fields.signPass.checked;
        entry.signMi = fields.signMi.checked;
        entry.sticker = entry.sticker || null;
        entry.months = Number(entry.months) || null;
    }
    entry.samples = collectEquipment("samples");
    entry.instruments = collectEquipment("instruments");
    return entry;
}

form.onsubmit = async event => {
    event.preventDefault();
    if (saving) return;
    for (const input of form.querySelectorAll("input:required:enabled,textarea:required:enabled")) {
        if (!input.value.trim()) {
            input.setCustomValidity("Введите значение");
            input.reportValidity();
            return;
        }
    }
    const entry = readEntry();
    if (!entry.samples.length && !entry.instruments.length) {
        byId("feedback").textContent = "Добавьте средство поверки.";
        byId("equipment").scrollIntoView({block:"center"});
        return;
    }
    saving = true;
    form.inert = true;
    byId("feedback").textContent = "Сохранение…";
    let saved = false;
    try {
        const response = await fetch(api, {method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(entry)});
        if (response.status === 409) {
            byId("feedback").textContent = "Запись уже изменена. Откройте её заново из журнала.";
        } else if (response.status === 400) {
            byId("feedback").textContent = response.headers.get("content-type")?.includes("text/plain")
                ? await response.text() : "Проверьте формат данных.";
        } else if (!response.ok) throw new Error();
        else saved = true;
    } catch {
        byId("feedback").textContent = "Не удалось сохранить. Проверьте соединение и повторите.";
    } finally {
        saving = false;
        form.inert = false;
    }
    if (saved) {
        dirty = false;
        if (!entry.revision) filters.reset();
        showList();
        notify("Поверка сохранена");
    }
};

let pickRequest;
async function findDevices() {
    pickRequest?.abort();
    pickRequest = new AbortController();
    const box = byId("choices");
    box.textContent = "Поиск…";
    try {
        const response = await fetch(api + "?search=" + encodeURIComponent(byId("pickSearch").value), {signal:pickRequest.signal});
        if (!response.ok) throw new Error();
        const {entries} = await response.json();
        box.textContent = entries.length ? "" : "Приборы не найдены";
        const used = new Set();
        for (const entry of entries) {
            const label = [entry.typeNumber, entry.modification, entry.numberKind === "factory" ? "Зав. №" : "Инв. №", entry.number, entry.owner].join(" · ");
            if (used.has(label)) continue;
            used.add(label);
            const button = document.createElement("button");
            button.textContent = label;
            button.onclick = () => {
                forgetType();
                for (const name of ["typeNumber","title","modification","numberKind","number","year","owner","months"]) {
                    fields[name].value = entry[name] ?? "";
                    fields[name].setCustomValidity("");
                }
                fields.primaryOnly.checked = entry.primaryOnly;
                updateResult();
                calculate();
                dirty = true;
                byId("picker").close();
            };
            box.append(button);
        }
    } catch (error) {
        if (error.name !== "AbortError") box.textContent = "Не удалось загрузить приборы.";
    }
}

function highlightSection() {
    if (byId("editor").hidden) return;
    const links = [...document.querySelectorAll("nav a")];
    let current = links.findLast(link => document.querySelector(link.hash).getBoundingClientRect().top < 125);
    if (window.scrollY + innerHeight >= document.documentElement.scrollHeight - 2) current = links.at(-1);
    for (const link of links) link.classList.toggle("current", link === (current || links[0]));
}

byId("create").onclick = () => openForm();
byId("home").onclick = byId("return").onclick = byId("cancel").onclick = showList;
byId("prev").onclick = () => { page--; loadList(); };
byId("next").onclick = () => { page++; loadList(); };
filters.oninput = debounce(() => { page = 0; loadList(); });
filters.onsubmit = event => { event.preventDefault(); page = 0; loadList(); };
filters.onreset = () => {
    page = 0;
    if (!byId("listView").hidden) queueMicrotask(loadList);
};
form.oninput = event => {
    dirty = true;
    event.target.setCustomValidity("");
    byId("feedback").textContent = "";
};
fields.signCipher.oninput = () => fields.signCipher.value = fields.signCipher.value.toUpperCase();
fields.typeNumber.oninput = () => {
    forgetType();
    fields.title.value = "";
    fields.months.value = "";
    calculate();
};
fields.typeNumber.onchange = () => {
    if (knownTypes.some(item => item.value === fields.typeNumber.value.trim())) byId("lookup").click();
};
fields.kind.onchange = fields.primaryOnly.onchange = updateResult;
for (const radio of fields.suitable) radio.onchange = updateResult;
fields.months.oninput = calculate;
fields.verifiedOn.onchange = () => {
    updateResult();
    if (selectedType) {
        refreshRegistryValues();
        if (fields.months.value) calculate();
    }
    else if (fields.months.value) calculate();
};
byId("pick").onclick = () => {
    byId("pickSearch").value = "";
    byId("picker").showModal();
    findDevices();
};
byId("closePicker").onclick = () => byId("picker").close();
byId("pickSearch").oninput = debounce(findDevices);
for (const button of form.querySelectorAll("[data-pick]")) {
    const type = button.dataset.pick;
    button.onclick = () => directory.pick(type, values => {
        if (type === "person") {
            for (const key of ["metrologist", "signCipher"]) {
                fields[key].value = values[key];
                fields[key].setCustomValidity("");
            }
        } else {
            addEquipment(type, values);
        }
        byId("feedback").textContent = "";
        dirty = true;
    });
}
for (const type of ["Sample","Instrument"]) {
    byId("add" + type).onclick = () => {
        const box = addEquipment(type.toLowerCase());
        box.querySelector("input").focus();
        dirty = true;
    };
}
window.addEventListener("scroll", highlightSection, {passive:true});
window.addEventListener("beforeunload", event => {
    if (dirty) {
        event.preventDefault();
        event.returnValue = true;
    }
});
loadList();
